import {
  expiredLeaseUpdate,
  type LiveActivityJobRecord,
  type LiveActivityJobStore,
  type LiveActivityTokenRecord,
} from "@munib-tracker/live-activity-delivery";
import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, LessThan, LessThanOrEqual, Repository } from "typeorm";
import { LiveActivityPushJobEntity, LiveActivityPushTokenEntity } from "../database/entities";

/**
 * TypeORM adapter for shared Live Activity delivery. A future Fly worker can
 * implement the same {@link LiveActivityJobStore} with Drizzle/pg.
 */
@Injectable()
export class TypeOrmLiveActivityJobStore implements LiveActivityJobStore {
  constructor(
    @InjectRepository(LiveActivityPushTokenEntity)
    private readonly tokenRepository: Repository<LiveActivityPushTokenEntity>,
    @InjectRepository(LiveActivityPushJobEntity)
    private readonly jobRepository: Repository<LiveActivityPushJobEntity>,
  ) {}

  /** One statement: the claim and its attempt count can never be split by a crash. */
  async claimJob(jobId: string): Promise<boolean> {
    const claimed = await this.jobRepository.update(
      { id: jobId, status: "pending" },
      { status: "processing", attempts: () => '"attempts" + 1' },
    );
    return Boolean(claimed.affected);
  }

  async getJobWithToken(jobId: string): Promise<LiveActivityJobRecord | null> {
    const job = await this.jobRepository.findOne({
      where: { id: jobId },
      relations: { activityToken: true },
    });
    if (!job) return null;
    return this.toJobRecord(job);
  }

  async saveJob(job: LiveActivityJobRecord): Promise<void> {
    // Targeted update — avoid TypeORM `.save()` wiping columns not on the DTO
    // (e.g. `phase`) when Nest and a future Fly worker share this adapter shape.
    await this.jobRepository.update(
      { id: job.id },
      {
        status: job.status,
        attempts: job.attempts,
        lastError: job.lastError,
        deliveredAt: job.deliveredAt,
        executeAt: job.executeAt,
        staleAt: job.staleAt,
        contentStateJson: job.contentStateJson,
        qstashMessageId: job.qstashMessageId,
        nextAttemptAt: job.nextAttemptAt ?? null,
      },
    );
  }

  /**
   * Guarded by the snapshot's ciphertext (fresh IV per registration): a
   * re-registration during the APNs call (rotated token, new expiry) wins, and
   * a status change never re-activates or overwrites an ended/invalid row. See
   * {@link LiveActivityJobStore.saveToken}.
   */
  async saveToken(token: LiveActivityTokenRecord): Promise<boolean> {
    const result =
      token.status === "active"
        ? await this.tokenRepository.update(
            { id: token.id, tokenCiphertext: token.tokenCiphertext },
            { lastPushAt: token.lastPushAt ?? null },
          )
        : await this.tokenRepository.update(
            { id: token.id, tokenCiphertext: token.tokenCiphertext, status: "active" },
            { status: token.status },
          );
    return Boolean(result.affected);
  }

  async cancelPendingForActivity(activityTokenId: number, reason: string): Promise<string[]> {
    const pending = await this.jobRepository.find({
      where: { activityTokenId, status: "pending" },
    });
    await this.jobRepository.update(
      { activityTokenId, status: "pending" },
      { status: "cancelled", lastError: reason },
    );
    return pending.map((job) => job.qstashMessageId).filter((id): id is string => Boolean(id));
  }

  /**
   * The crashed attempt was counted at claim, so recovery backs off, or fails
   * the job at the attempt cap ({@link expiredLeaseUpdate}), instead of
   * resending at once forever. Each row is re-checked as it is updated so a
   * job reclaimed in between keeps its new lease.
   */
  async recoverExpiredLeases(leaseMs: number, now = new Date()): Promise<void> {
    const expired = {
      status: "processing" as const,
      updatedAt: LessThan(new Date(now.getTime() - leaseMs)),
    };
    const rows = await this.jobRepository.find({
      where: expired,
      select: { id: true, attempts: true },
    });
    for (const row of rows) {
      await this.jobRepository.update(
        { id: row.id, ...expired },
        expiredLeaseUpdate(row.attempts, now),
      );
    }
  }

  /**
   * Due pending jobs, skipping those still backing off. Ordered by the time
   * each is actually due again, so a job that keeps failing sinks behind newer
   * work instead of pinning the head of the queue (JOB-4).
   */
  async listDuePendingJobIds(limit: number, now = new Date()): Promise<string[]> {
    const rows = await this.jobRepository
      .createQueryBuilder("job")
      .select("job.id", "id")
      .where("job.status = :status", { status: "pending" })
      .andWhere("job.executeAt <= :now", { now })
      .andWhere("(job.nextAttemptAt IS NULL OR job.nextAttemptAt <= :now)", { now })
      .orderBy('COALESCE("job"."nextAttemptAt", "job"."executeAt")', "ASC")
      .limit(limit)
      .getRawMany<{ id: string }>();
    return rows.map((row) => row.id);
  }

  async hasNewerDueJob(
    job: Pick<LiveActivityJobRecord, "id" | "activityTokenId" | "executeAt">,
    now: Date,
  ): Promise<boolean> {
    const count = await this.jobRepository
      .createQueryBuilder("job")
      .where("job.activityTokenId = :activityTokenId", { activityTokenId: job.activityTokenId })
      .andWhere("job.id != :id", { id: job.id })
      .andWhere("job.executeAt > :executeAt", { executeAt: job.executeAt })
      .andWhere("job.executeAt <= :now", { now })
      .andWhere("job.status IN (:...statuses)", {
        statuses: ["pending", "processing", "delivered"],
      })
      .getCount();
    return count > 0;
  }

  async expireActiveTokens(now = new Date()): Promise<number[]> {
    const expired = await this.tokenRepository.find({
      where: { status: "active", expiresAt: LessThanOrEqual(now) },
    });
    for (const activity of expired) {
      activity.status = "expired";
      await this.tokenRepository.save(activity);
    }
    return expired.map((activity) => activity.id);
  }

  async deleteOldExpiredTokens(cutoff: Date): Promise<number> {
    // Ended / invalid rows still hold an encrypted APNs token — purge them on
    // the same retention as naturally expired activities (jobs cascade).
    const result = await this.tokenRepository.delete({
      status: In(["expired", "ended", "invalid"]),
      updatedAt: LessThan(cutoff),
    });
    return result.affected ?? 0;
  }

  private toJobRecord(job: LiveActivityPushJobEntity): LiveActivityJobRecord {
    return {
      id: job.id,
      activityTokenId: job.activityTokenId,
      executeAt: job.executeAt,
      staleAt: job.staleAt ?? null,
      contentStateJson: job.contentStateJson,
      status: job.status,
      attempts: job.attempts,
      lastError: job.lastError ?? null,
      deliveredAt: job.deliveredAt ?? null,
      qstashMessageId: job.qstashMessageId ?? null,
      nextAttemptAt: job.nextAttemptAt ?? null,
      activityToken: {
        id: job.activityToken.id,
        tokenCiphertext: job.activityToken.tokenCiphertext,
        apnsEnvironment: job.activityToken.apnsEnvironment,
        status: job.activityToken.status,
        expiresAt: job.activityToken.expiresAt,
        lastPushAt: job.activityToken.lastPushAt ?? null,
      },
    };
  }
}
