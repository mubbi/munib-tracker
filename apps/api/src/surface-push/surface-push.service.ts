import { createHash, randomUUID } from "node:crypto";
import {
  createExpoPushSender,
  createWebPushSender,
  deliverSurfaceJob,
  dispatchDueSurfaceJobs,
  fetchExpoPushReceipts,
  isValidExpoPushToken,
  MAX_PAYLOAD_BYTES,
  SurfaceDeliveryError,
  type SurfaceSender,
} from "@munib-tracker/surface-push-delivery";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { Not, Repository } from "typeorm";
import { AuthService, hashDeviceId } from "../auth/auth.service";
import { assertWithinRateLimit } from "../common/durable-rate-limit";
import type { EnvironmentVariables } from "../config/env.schema";
import { SurfacePushJobEntity, SurfacePushRegistrationEntity } from "../database/entities";
import type {
  SurfacePushDispatchResponseDto,
  SurfacePushLifecycleDto,
  SurfacePushRegistrationResponseDto,
  UpsertSurfacePushDto,
} from "./dto/surface-push.dto";
import { SurfacePushQStashService } from "./surface-push-qstash.service";
import { TypeOrmSurfaceJobStore } from "./typeorm-surface-job-store";
import { parseWebPushSubscriptionTarget } from "./web-push-endpoint";

/**
 * Registrations per account per hour. Each one schedules up to 48 QStash
 * messages and the endpoint accepts any well-formed Expo token, so without a
 * cap one account (guests are free) could flood the job tables and QStash.
 * The app registers once per started Salah tracking session.
 */
const REGISTRATIONS_PER_HOUR = 30;
const HOUR_MS = 3_600_000;
/**
 * Server-side cap on a registration's lifetime and scheduling horizon (JOB-4),
 * whatever the client sends: the app precomputes 48 h of phases; one hour of
 * slack absorbs clock skew. `expiresAt` defaults to (and is clamped at) this;
 * updates scheduled past the effective expiry are dropped.
 */
export const MAX_SURFACE_REGISTRATION_LIFETIME_MS = 49 * HOUR_MS;
/**
 * Active registrations per account. One per device/browser is the norm;
 * registering past the cap ends the oldest (their pending jobs are cancelled).
 */
export const MAX_ACTIVE_SURFACE_REGISTRATIONS_PER_USER = 10;

/** Error class + delivery code only: never messages, targets or payloads. */
export function describeSurfaceError(error: unknown): string {
  if (error instanceof SurfaceDeliveryError) return `${error.name}(${error.code})`;
  return error instanceof Error ? error.name : typeof error;
}

@Injectable()
export class SurfacePushService {
  private readonly logger = new Logger(SurfacePushService.name);

  constructor(
    @InjectRepository(SurfacePushRegistrationEntity)
    private readonly registrationRepository: Repository<SurfacePushRegistrationEntity>,
    @InjectRepository(SurfacePushJobEntity)
    private readonly jobRepository: Repository<SurfacePushJobEntity>,
    private readonly authService: AuthService,
    private readonly qstash: SurfacePushQStashService,
    private readonly store: TypeOrmSurfaceJobStore,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async upsert(
    accessToken: string,
    dto: UpsertSurfacePushDto,
  ): Promise<SurfacePushRegistrationResponseDto> {
    const user = await this.requireAnyUser(accessToken);
    await assertWithinRateLimit(
      {
        key: `surface-push:register:${user.userId}`,
        limit: REGISTRATIONS_PER_HOUR,
        windowMs: HOUR_MS,
      },
      "Too many surface push registrations",
    );
    const now = new Date();
    const target = this.normalizeTarget(dto.channel, dto.target);
    const targetHash = hashTarget(target);

    const overdueGraceMs = 30 * 60_000;
    const horizon = new Date(now.getTime() + MAX_SURFACE_REGISTRATION_LIFETIME_MS);
    const requestedExpiry = dto.expiresAt ? new Date(dto.expiresAt) : null;
    const expiresAt = requestedExpiry && requestedExpiry < horizon ? requestedExpiry : horizon;
    // Last write wins per dedupeKey — a duplicate would violate
    // `surface_push_jobs_dedupe_unique` and 500 the whole registration.
    const byDedupeKey = new Map<
      string,
      (typeof dto.updates)[number] & {
        executeDate: Date;
        staleDate: Date | null;
        payloadJson: string;
      }
    >();
    for (const update of dto.updates) {
      const executeDate = new Date(update.executeAt);
      if (executeDate.getTime() < now.getTime() - overdueGraceMs) continue;
      // Past the registration's (server-capped) expiry the job could only be
      // cancelled at delivery; don't create it or its QStash message.
      if (executeDate > expiresAt) continue;
      const staleDate = update.staleAt ? new Date(update.staleAt) : null;
      byDedupeKey.set(update.dedupeKey, {
        ...update,
        executeDate,
        staleDate: staleDate && staleDate > expiresAt ? expiresAt : staleDate,
        payloadJson: this.validatePayload(update.payload),
      });
    }
    const updates = [...byDedupeKey.values()].sort(
      (a, b) => a.executeDate.getTime() - b.executeDate.getTime(),
    );

    if (updates.length === 0) {
      throw new BadRequestException("No future surface push updates");
    }

    let registration = await this.registrationRepository.findOne({ where: { targetHash } });
    if (registration && registration.userId !== user.userId) {
      // Authenticated reassignment: transfer the endpoint/token to the current user.
      registration.userId = user.userId;
    }

    if (registration) {
      const duePending = await this.jobRepository
        .createQueryBuilder("job")
        .where("job.registrationId = :id", { id: registration.id })
        .andWhere("job.status = :status", { status: "pending" })
        .andWhere("job.executeAt <= :now", { now })
        .orderBy("job.executeAt", "ASC")
        .getMany();
      for (const job of duePending) {
        try {
          await this.deliver(job.id);
        } catch (error) {
          // Best-effort; replacement schedule still includes catch-up.
          this.logger.warn(
            `surface push catch-up ${job.id} failed: ${describeSurfaceError(error)}`,
          );
        }
      }
    }

    const oldMessageIds = registration
      ? (
          await this.jobRepository.find({
            where: { registrationId: registration.id, status: "pending" },
          })
        )
          .map((job) => job.qstashMessageId)
          .filter((id): id is string => Boolean(id))
      : [];

    registration =
      registration ??
      this.registrationRepository.create({
        userId: user.userId,
        targetHash,
      });
    registration.userId = user.userId;
    registration.channel = dto.channel;
    registration.targetHash = targetHash;
    registration.target = target;
    registration.sessionId = dto.sessionId ?? null;
    // Guest device id = bearer credential (API-SEC-10): stored hashed only.
    registration.deviceId = dto.deviceId?.trim() ? hashDeviceId(dto.deviceId.trim()) : null;
    registration.status = "active";
    registration.expiresAt = expiresAt;
    await this.enforceActiveQuota(user.userId, registration.id ?? null);
    registration = await this.registrationRepository.save(registration);

    await this.jobRepository.delete({ registrationId: registration.id });
    await this.qstash.cancel(oldMessageIds);

    const registrationId = registration.id;
    const jobs = await this.jobRepository.save(
      updates.map((update) =>
        this.jobRepository.create({
          id: randomUUID(),
          registrationId,
          channel: dto.channel,
          phase: update.phase,
          dedupeKey: update.dedupeKey,
          executeAt: update.executeDate,
          staleAt: update.staleDate,
          payloadJson: update.payloadJson,
          status: "pending",
        }),
      ),
    );

    await Promise.all(
      jobs.map(async (job) => {
        try {
          const fireAt = job.executeAt.getTime() < Date.now() ? new Date() : job.executeAt;
          job.qstashMessageId = await this.qstash.schedule(job.id, fireAt);
          // Only the column that changed (JOB-5): an overdue job can be claimed
          // and delivered by QStash / cron before publish returns, and a full
          // `save(job)` would write the stale `pending` status back over it
          // (then the next tick sends it again: a duplicate visible push).
          if (job.qstashMessageId) {
            await this.jobRepository.update(
              { id: job.id },
              { qstashMessageId: job.qstashMessageId },
            );
          }
        } catch (error) {
          job.lastError = error instanceof Error ? error.message : String(error);
          await this.jobRepository.update({ id: job.id }, { lastError: job.lastError });
        }
      }),
    );

    return {
      registrationId: registration.id,
      channel: registration.channel,
      scheduled: jobs.length,
      sessionId: registration.sessionId ?? null,
    };
  }

  async lifecycle(
    accessToken: string,
    registrationId: number,
    dto: SurfacePushLifecycleDto,
  ): Promise<void> {
    const user = await this.requireAnyUser(accessToken);
    const registration = await this.registrationRepository.findOne({
      where: { id: registrationId },
    });
    if (!registration) return;
    if (registration.userId !== user.userId) throw new ForbiddenException();
    registration.status = "ended";
    await this.registrationRepository.save(registration);
    const messageIds = await this.store.cancelPendingForRegistration(
      registration.id,
      `Surface ${dto.state}`,
    );
    await this.qstash.cancel(messageIds);
  }

  async deleteRegistration(accessToken: string, registrationId: number): Promise<void> {
    const user = await this.requireAnyUser(accessToken);
    const registration = await this.registrationRepository.findOne({
      where: { id: registrationId },
    });
    if (!registration) return;
    if (registration.userId !== user.userId) throw new ForbiddenException();
    const messageIds = await this.store.cancelPendingForRegistration(
      registration.id,
      "Registration deleted",
    );
    await this.qstash.cancel(messageIds);
    await this.registrationRepository.delete({ id: registrationId });
  }

  async deliver(jobId: string): Promise<void> {
    try {
      await deliverSurfaceJob({
        store: this.store,
        senders: this.senders(),
        jobId,
        cancelScheduledMessages: (messageIds) => this.qstash.cancel(messageIds),
      });
    } catch (error: unknown) {
      this.rethrowAsHttp(error);
    }
  }

  async dispatchDue(): Promise<SurfacePushDispatchResponseDto> {
    const result = await dispatchDueSurfaceJobs({
      store: this.store,
      senders: this.senders(),
      cancelScheduledMessages: (messageIds) => this.qstash.cancel(messageIds),
      // JOB-6: prune registrations Expo later reports as DeviceNotRegistered.
      fetchExpoReceipts: (ticketIds) => fetchExpoPushReceipts(ticketIds),
      // JOB-7: swallowed errors are logged by job id + error class only.
      onError: (error, { step, jobId }) =>
        this.logger.warn(
          step === "deliver"
            ? `surface push job ${jobId} failed: ${describeSurfaceError(error)}`
            : `surface push receipt check failed: ${describeSurfaceError(error)}`,
        ),
    });
    const { outcomes, receipts } = result;
    if (result.processed > 0 || result.deferred > 0 || receipts.checked > 0) {
      this.logger.log(
        `surface push dispatch: delivered=${outcomes.delivered} retrying=${outcomes.retrying} ` +
          `failed=${outcomes.failed} invalidated=${outcomes.invalidated} ` +
          `cancelled=${outcomes.cancelled} skipped=${outcomes.skipped} deferred=${result.deferred} ` +
          `receipts=${receipts.checked} receiptInvalidated=${receipts.invalidated}`,
      );
    }
    return { processed: result.processed, cleaned: result.cleaned };
  }

  /**
   * Keep at most {@link MAX_ACTIVE_SURFACE_REGISTRATIONS_PER_USER} active
   * registrations per account, counting the one being saved; the oldest others
   * are ended and their pending jobs + QStash messages cancelled.
   */
  private async enforceActiveQuota(userId: string, currentId: number | null): Promise<void> {
    const others = await this.registrationRepository.find({
      where: {
        userId,
        status: "active",
        ...(currentId != null ? { id: Not(currentId) } : {}),
      },
      order: { updatedAt: "DESC", id: "DESC" },
      select: { id: true },
    });
    for (const row of others.slice(MAX_ACTIVE_SURFACE_REGISTRATIONS_PER_USER - 1)) {
      await this.registrationRepository.update({ id: row.id }, { status: "ended" });
      const messageIds = await this.store.cancelPendingForRegistration(
        row.id,
        "Ended: account registration limit",
      );
      await this.qstash.cancel(messageIds);
    }
  }

  private senders(): Partial<Record<"expo" | "web_push", SurfaceSender>> {
    const senders: Partial<Record<"expo" | "web_push", SurfaceSender>> = {
      expo: createExpoPushSender(),
    };
    const publicKey = this.config.get("VAPID_PUBLIC_KEY", { infer: true })?.trim();
    const privateKey = this.config.get("VAPID_PRIVATE_KEY", { infer: true })?.trim();
    const subject =
      this.config.get("VAPID_SUBJECT", { infer: true })?.trim() ||
      "mailto:support@munibtracker.app";
    if (publicKey && privateKey) {
      senders.web_push = createWebPushSender({ publicKey, privateKey, subject });
    }

    return senders;
  }

  private normalizeTarget(channel: "expo" | "web_push", raw: string): string {
    if (channel === "expo") {
      const token = raw.trim();
      if (!isValidExpoPushToken(token)) {
        throw new BadRequestException("A valid Expo push token is required");
      }
      return token;
    }
    try {
      JSON.parse(raw);
    } catch {
      throw new BadRequestException("Web Push target must be subscription JSON");
    }
    // Shape + https + a known push-service host: the endpoint is POSTed to on
    // delivery, so an arbitrary URL would be an SSRF primitive.
    const subscription = parseWebPushSubscriptionTarget(raw);
    if (!subscription) {
      throw new BadRequestException("Invalid Web Push subscription");
    }
    return JSON.stringify(subscription);
  }

  private validatePayload(value: Record<string, unknown>): string {
    const json = JSON.stringify(value);
    if (Buffer.byteLength(json) > MAX_PAYLOAD_BYTES) {
      throw new BadRequestException("Surface push payload exceeds size budget");
    }
    return json;
  }

  private async requireAnyUser(accessToken: string) {
    if (!accessToken) throw new UnauthorizedException("Missing bearer token");
    return this.authService.getCurrentUser(accessToken);
  }

  /**
   * Map delivery outcomes for the QStash callback: retryable states (too early,
   * in flight, transient provider failure, sender not configured) are 503 so
   * QStash backs off and retries; they are not client errors.
   */
  private rethrowAsHttp(error: unknown): never {
    if (error instanceof SurfaceDeliveryError) {
      if (error.code === "NOT_FOUND") throw new NotFoundException(error.message);
      throw new ServiceUnavailableException(error.message);
    }
    throw error;
  }
}

function hashTarget(target: string): string {
  return createHash("sha256").update(target).digest("hex");
}
