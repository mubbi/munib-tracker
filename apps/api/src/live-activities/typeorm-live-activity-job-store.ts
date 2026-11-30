import type {
  LiveActivityJobRecord,
  LiveActivityJobStore,
  LiveActivityTokenRecord,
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

  async claimJob(jobId: string): Promise<boolean> {
    const claimed = await this.jobRepository.update(
      { id: jobId, status: "pending" },
      { status: "processing" },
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

  async saveToken(token: LiveActivityTokenRecord): Promise<void> {
    await this.tokenRepository.update(
      { id: token.id },
      {
        status: token.status,
        expiresAt: token.expiresAt,
        lastPushAt: token.lastPushAt,
        tokenCiphertext: token.tokenCiphertext,
        apnsEnvironment: token.apnsEnvironment,
      },
    );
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

  async recoverExpiredLeases(leaseMs: number, now = new Date()): Promise<void> {
    await this.jobRepository.update(
      {
        status: "processing",
        updatedAt: LessThan(new Date(now.getTime() - leaseMs)),
      },
      { status: "pending", lastError: "Recovered expired processing lease" },
    );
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
