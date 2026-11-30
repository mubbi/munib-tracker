import { randomUUID } from "node:crypto";
import {
  ACTIVITY_LIFETIME_MS,
  deliverLiveActivityJob,
  dispatchDueLiveActivityJobs,
  encryptActivityKitToken,
  hashActivityKitToken,
  LiveActivityDeliveryError,
  MAX_CONTENT_STATE_BYTES,
  resolveActivityKitEncryptionKey,
} from "@munib-tracker/live-activity-delivery";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { In, MoreThan, Not, Repository } from "typeorm";
import { AuthService } from "../auth/auth.service";
import { assertWithinRateLimit } from "../common/durable-rate-limit";
import type { EnvironmentVariables } from "../config/env.schema";
import { LiveActivityPushJobEntity, LiveActivityPushTokenEntity } from "../database/entities";
import { ApnsLiveActivityService } from "./apns-live-activity.service";
import type {
  LiveActivityDispatchResponseDto,
  LiveActivityLifecycleDto,
  LiveActivityRegistrationResponseDto,
  UpsertLiveActivityDto,
} from "./dto/live-activity.dto";
import { LiveActivityQStashService } from "./live-activity-qstash.service";
import { TypeOrmLiveActivityJobStore } from "./typeorm-live-activity-job-store";

/**
 * Registrations per account per hour (API-SEC-2). Each one can schedule 24
 * QStash messages and APNs sends; guest accounts are free, so without a cap one
 * account could exhaust the shared QStash quota. Same limit as surface push.
 * The app registers once per started activity plus a few schedule refreshes.
 */
export const LIVE_ACTIVITY_REGISTRATIONS_PER_HOUR = 30;
/**
 * Active Live Activities per account (API-SEC-2 job quota: at most this x 24
 * pending jobs). One per device is the norm; registering past the cap ends the
 * oldest activities (they stop receiving remote updates) instead of failing.
 */
export const MAX_ACTIVE_LIVE_ACTIVITIES_PER_USER = 5;
const HOUR_MS = 3_600_000;

/** Error class + delivery code only: never messages, tokens or content-state. */
export function describeJobError(error: unknown): string {
  if (error instanceof LiveActivityDeliveryError) return `${error.name}(${error.code})`;
  return error instanceof Error ? error.name : typeof error;
}

@Injectable()
export class LiveActivitiesService {
  private readonly logger = new Logger(LiveActivitiesService.name);

  constructor(
    @InjectRepository(LiveActivityPushTokenEntity)
    private readonly tokenRepository: Repository<LiveActivityPushTokenEntity>,
    @InjectRepository(LiveActivityPushJobEntity)
    private readonly jobRepository: Repository<LiveActivityPushJobEntity>,
    private readonly authService: AuthService,
    private readonly apns: ApnsLiveActivityService,
    private readonly qstash: LiveActivityQStashService,
    private readonly store: TypeOrmLiveActivityJobStore,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async upsert(
    accessToken: string,
    dto: UpsertLiveActivityDto,
  ): Promise<LiveActivityRegistrationResponseDto> {
    const user = await this.authService.getCurrentUser(accessToken);
    await assertWithinRateLimit(
      {
        key: `live-activity:register:${user.userId}`,
        limit: LIVE_ACTIVITY_REGISTRATIONS_PER_HOUR,
        windowMs: HOUR_MS,
      },
      "Too many Live Activity registrations",
    );
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ACTIVITY_LIFETIME_MS);
    // Accept overdue catch-up flips for up to the after-Salah window (30 min).
    // Clients re-queue the latest due boundary with its original executeAt so a
    // cancel/recreate race cannot leave ActivityKit stuck on afterSalah.
    const overdueGraceMs = 30 * 60_000;
    // Last write wins per (phase, executeAt) — a duplicate would violate
    // `live_activity_push_jobs_phase_unique` and 500 the whole registration.
    const byBoundary = new Map<
      string,
      (typeof dto.updates)[number] & {
        executeDate: Date;
        staleDate: Date | null;
        contentStateJson: string;
      }
    >();
    for (const update of dto.updates) {
      const executeDate = new Date(update.executeAt);
      if (executeDate.getTime() < now.getTime() - overdueGraceMs) continue;
      byBoundary.set(`${update.phase}@${executeDate.getTime()}`, {
        ...update,
        executeDate,
        staleDate: update.staleAt ? new Date(update.staleAt) : null,
        contentStateJson: this.validateContentState(update.contentState),
      });
    }
    const updates = [...byBoundary.values()].sort(
      (a, b) => a.executeDate.getTime() - b.executeDate.getTime(),
    );

    if (updates.length === 0) throw new BadRequestException("No future Live Activity updates");
    if (updates.some((update) => update.executeDate > expiresAt)) {
      throw new BadRequestException("Live Activity updates cannot exceed ActivityKit lifetime");
    }

    const tokenHash = hashActivityKitToken(dto.pushToken);
    const existing = await this.tokenRepository.findOne({ where: { activityId: dto.activityId } });
    if (existing && existing.userId !== user.userId) {
      // Same device after sign-out / account switch: presenting the exact
      // ActivityKit token proves possession, so hand the activity over instead
      // of silently stranding the lock screen without remote updates.
      if (existing.tokenHash !== tokenHash) {
        throw new ForbiddenException("Live Activity belongs to another account");
      }
      existing.userId = user.userId;
    }

    // Deliver already-due pending jobs before wiping them. Otherwise a sync that
    // lands just after a phase boundary deletes the overdue row and cancels
    // QStash before APNs ever updates the lock screen.
    if (existing) {
      const duePending = await this.jobRepository
        .createQueryBuilder("job")
        .where("job.activityTokenId = :id", { id: existing.id })
        .andWhere("job.status = :status", { status: "pending" })
        .andWhere("job.executeAt <= :now", { now })
        .orderBy("job.executeAt", "ASC")
        .getMany();
      for (const job of duePending) {
        try {
          await this.deliver(job.id);
        } catch (error) {
          // Best-effort; the replacement schedule below still includes catch-up.
          this.logger.warn(`live activity catch-up ${job.id} failed: ${describeJobError(error)}`);
        }
      }
    }

    const oldMessageIds = existing
      ? (
          await this.jobRepository.find({
            where: { activityTokenId: existing.id, status: "pending" },
          })
        )
          .map((job) => job.qstashMessageId)
          .filter((id): id is string => Boolean(id))
      : [];

    let activity =
      existing ??
      this.tokenRepository.create({
        activityId: dto.activityId,
        userId: user.userId,
      });
    // ActivityKit may reuse a push token across restarts; clear older rows that
    // still hold the same hash so the unique index does not reject the upsert.
    const staleRows = await this.tokenRepository.find({ where: { tokenHash } });
    const staleIds = staleRows.map((row) => row.id).filter((id) => id !== existing?.id);
    if (staleIds.length > 0) {
      const staleMessageIds = (
        await this.jobRepository.find({
          where: { activityTokenId: In(staleIds), status: "pending" },
        })
      )
        .map((job) => job.qstashMessageId)
        .filter((id): id is string => Boolean(id));
      await this.tokenRepository.delete({ id: In(staleIds) });
      await this.qstash.cancel(staleMessageIds);
    }

    await this.enforceActiveQuota(user.userId, existing?.id ?? null, now);

    activity.tokenHash = tokenHash;
    activity.tokenCiphertext = encryptActivityKitToken(dto.pushToken, this.encryptionKey());
    activity.apnsEnvironment = dto.environment;
    activity.status = "active";
    activity.expiresAt = expiresAt;
    activity = await this.tokenRepository.save(activity);

    await this.jobRepository.delete({ activityTokenId: activity.id });
    await this.qstash.cancel(oldMessageIds);

    const jobs = await this.jobRepository.save(
      updates.map((update) =>
        this.jobRepository.create({
          id: randomUUID(),
          activityTokenId: activity.id,
          phase: update.phase,
          executeAt: update.executeDate,
          staleAt: update.staleDate,
          contentStateJson: update.contentStateJson,
          status: "pending",
        }),
      ),
    );

    await Promise.all(
      jobs.map(async (job) => {
        try {
          // Overdue catch-up jobs use a past executeAt; ask QStash to run ASAP.
          const fireAt = job.executeAt.getTime() < Date.now() ? new Date() : job.executeAt;
          job.qstashMessageId = await this.qstash.schedule(job.id, fireAt);
          // Only the column that changed (JOB-5): an overdue job can be claimed
          // and delivered by QStash / cron before publish returns, and a full
          // `save(job)` would write the stale `pending` status back over it.
          if (job.qstashMessageId) {
            await this.jobRepository.update(
              { id: job.id },
              { qstashMessageId: job.qstashMessageId },
            );
          }
        } catch (error) {
          // Durable DB + the minute cron remain the fallback if QStash is down.
          job.lastError = this.errorMessage(error);
          await this.jobRepository.update({ id: job.id }, { lastError: job.lastError });
        }
      }),
    );

    return {
      activityId: activity.activityId,
      expiresAt: expiresAt.toISOString(),
      scheduled: jobs.length,
    };
  }

  async lifecycle(
    accessToken: string,
    activityId: string,
    dto: LiveActivityLifecycleDto,
  ): Promise<void> {
    const user = await this.authService.getCurrentUser(accessToken);
    const activity = await this.tokenRepository.findOne({ where: { activityId } });
    if (!activity) return;
    if (activity.userId !== user.userId) throw new ForbiddenException();
    activity.status = "ended";
    await this.tokenRepository.save(activity);
    const messageIds = await this.store.cancelPendingForActivity(
      activity.id,
      `Activity ${dto.state}`,
    );
    await this.qstash.cancel(messageIds);
  }

  async deliver(jobId: string): Promise<void> {
    try {
      await deliverLiveActivityJob({
        store: this.store,
        apns: this.apns.getClient(),
        encryptionKey: this.encryptionKey(),
        jobId,
        cancelScheduledMessages: (messageIds: string[]) => this.qstash.cancel(messageIds),
      });
    } catch (error: unknown) {
      this.rethrowAsHttp(error);
    }
  }

  async dispatchDue(): Promise<LiveActivityDispatchResponseDto> {
    const result = await dispatchDueLiveActivityJobs({
      store: this.store,
      apns: this.apns.getClient(),
      encryptionKey: this.encryptionKey(),
      cancelScheduledMessages: (messageIds: string[]) => this.qstash.cancel(messageIds),
      // JOB-7: swallowed per-job errors are logged by job id + error class.
      onError: (error, { jobId }) =>
        this.logger.warn(`live activity job ${jobId} failed: ${describeJobError(error)}`),
    });
    const { outcomes } = result;
    if (result.processed > 0 || result.deferred > 0) {
      this.logger.log(
        `live activity dispatch: delivered=${outcomes.delivered} retrying=${outcomes.retrying} ` +
          `failed=${outcomes.failed} invalidated=${outcomes.invalidated} ` +
          `cancelled=${outcomes.cancelled} skipped=${outcomes.skipped} deferred=${result.deferred}`,
      );
    }
    return { processed: result.processed, cleaned: result.cleaned };
  }

  /**
   * API-SEC-2 job quota: keep at most {@link MAX_ACTIVE_LIVE_ACTIVITIES_PER_USER}
   * active activities per account, counting the one being registered. The
   * oldest others are ended and their pending jobs + QStash messages cancelled.
   */
  private async enforceActiveQuota(
    userId: string,
    currentId: number | null,
    now: Date,
  ): Promise<void> {
    const others = await this.tokenRepository.find({
      where: {
        userId,
        status: "active",
        expiresAt: MoreThan(now),
        ...(currentId != null ? { id: Not(currentId) } : {}),
      },
      order: { updatedAt: "DESC", id: "DESC" },
      select: { id: true },
    });
    const evicted = others.slice(MAX_ACTIVE_LIVE_ACTIVITIES_PER_USER - 1);
    for (const row of evicted) {
      await this.tokenRepository.update({ id: row.id }, { status: "ended" });
      const messageIds = await this.store.cancelPendingForActivity(
        row.id,
        "Ended: account Live Activity limit",
      );
      await this.qstash.cancel(messageIds);
    }
  }

  private validateContentState(value: Record<string, unknown>): string {
    const json = JSON.stringify(value);
    if (Buffer.byteLength(json) > MAX_CONTENT_STATE_BYTES) {
      throw new BadRequestException("Live Activity content state exceeds APNs payload budget");
    }
    for (const key of ["prayerId", "prayerName", "phase", "actionLabel", "actionDeepLink"]) {
      if (typeof value[key] !== "string") {
        throw new BadRequestException(`Live Activity content state is missing ${key}`);
      }
    }
    for (const key of ["targetTimeMs", "minutesUntil", "progressPercent"]) {
      if (typeof value[key] !== "number" || !Number.isFinite(value[key])) {
        throw new BadRequestException(`Live Activity content state has invalid ${key}`);
      }
    }
    if (
      !(value.actionDeepLink as string).startsWith("munib-tracker://") ||
      (typeof value.deepLink === "string" && !value.deepLink.startsWith("munib-tracker://"))
    ) {
      throw new BadRequestException("Live Activity links must use the app scheme");
    }
    return json;
  }

  private encryptionKey(): Buffer {
    try {
      return resolveActivityKitEncryptionKey({
        encryptionKeyBase64: this.config.get("ACTIVITYKIT_TOKEN_ENCRYPTION_KEY", { infer: true }),
        jwtSecret: this.config.get("JWT_SECRET", { infer: true }),
      });
    } catch (error: unknown) {
      if (error instanceof LiveActivityDeliveryError) {
        throw new ServiceUnavailableException(error.message);
      }
      throw error;
    }
  }

  private rethrowAsHttp(error: unknown): never {
    if (error instanceof LiveActivityDeliveryError) {
      if (error.code === "NOT_FOUND") throw new NotFoundException(error.message);
      if (
        error.code === "TOO_EARLY" ||
        error.code === "IN_FLIGHT" ||
        error.code === "TRANSIENT_APNS" ||
        error.retryable
      ) {
        throw new ServiceUnavailableException(error.message);
      }
      throw new ServiceUnavailableException(error.message);
    }
    throw error;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message.slice(0, 1_000) : "Unknown error";
  }
}
