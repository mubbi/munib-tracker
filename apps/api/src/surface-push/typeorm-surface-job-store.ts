import {
  type ExpoTicketRecord,
  expiredLeaseUpdate,
  type SurfaceJobRecord,
  type SurfaceJobStore,
  type SurfaceReceiptStore,
  type SurfaceRegistrationRecord,
} from "@munib-tracker/surface-push-delivery";
import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, IsNull, LessThan, LessThanOrEqual, Repository } from "typeorm";
import { SurfacePushJobEntity, SurfacePushRegistrationEntity } from "../database/entities";

@Injectable()
export class TypeOrmSurfaceJobStore implements SurfaceJobStore, SurfaceReceiptStore {
  constructor(
    @InjectRepository(SurfacePushJobEntity)
    private readonly jobRepository: Repository<SurfacePushJobEntity>,
    @InjectRepository(SurfacePushRegistrationEntity)
    private readonly registrationRepository: Repository<SurfacePushRegistrationEntity>,
  ) {}

  /** One statement: the claim and its attempt count can never be split by a crash. */
  async claimJob(jobId: string): Promise<boolean> {
    const result = await this.jobRepository
      .createQueryBuilder()
      .update(SurfacePushJobEntity)
      .set({
        status: "processing",
        attempts: () => '"attempts" + 1',
        updatedAt: () => "CURRENT_TIMESTAMP",
      })
      .where("id = :jobId AND status = :status", { jobId, status: "pending" })
      .execute();
    return (result.affected ?? 0) > 0;
  }

  async getJobWithRegistration(jobId: string): Promise<SurfaceJobRecord | null> {
    const job = await this.jobRepository.findOne({
      where: { id: jobId },
      relations: { registration: true },
    });
    if (!job?.registration) return null;
    return this.toRecord(job);
  }

  async saveJob(job: SurfaceJobRecord): Promise<void> {
    await this.jobRepository.update(
      { id: job.id },
      {
        status: job.status,
        attempts: job.attempts,
        lastError: job.lastError,
        deliveredAt: job.deliveredAt,
        qstashMessageId: job.qstashMessageId ?? undefined,
        nextAttemptAt: job.nextAttemptAt ?? null,
        expoTicketId: job.expoTicketId ?? null,
      },
    );
  }

  /**
   * Targeted, guarded updates (never `save()`, which would insert a row deleted
   * meanwhile): a re-registration during the provider call (new expiry,
   * re-activated) wins, and a status change never re-activates a row. See
   * {@link SurfaceJobStore.saveRegistration}.
   */
  async saveRegistration(registration: SurfaceRegistrationRecord): Promise<boolean> {
    const { id, expiresAt } = registration;
    const result =
      registration.status === "active"
        ? await this.registrationRepository.update(
            { id },
            { lastPushAt: registration.lastPushAt ?? null },
          )
        : await this.registrationRepository.update(
            {
              id,
              status: "active",
              expiresAt: expiresAt == null ? IsNull() : LessThanOrEqual(expiresAt),
            },
            { status: registration.status },
          );
    return Boolean(result.affected);
  }

  async cancelPendingForRegistration(registrationId: number, reason: string): Promise<string[]> {
    const pending = await this.jobRepository.find({
      where: { registrationId, status: "pending" },
    });
    const messageIds = pending
      .map((job) => job.qstashMessageId)
      .filter((id): id is string => Boolean(id));
    if (pending.length > 0) {
      await this.jobRepository
        .createQueryBuilder()
        .update(SurfacePushJobEntity)
        .set({ status: "cancelled", lastError: reason })
        .where("registrationId = :registrationId AND status = :status", {
          registrationId,
          status: "pending",
        })
        .execute();
    }
    return messageIds;
  }

  /**
   * The crashed attempt was counted at claim, so recovery backs off, or fails
   * the job at the attempt cap ({@link expiredLeaseUpdate}), instead of
   * resending at once forever. Each row is re-checked as it is updated so a
   * job reclaimed in between keeps its new lease.
   */
  async recoverExpiredLeases(leaseMs: number, now: Date = new Date()): Promise<void> {
    const expired = {
      status: "processing" as const,
      updatedAt: LessThanOrEqual(new Date(now.getTime() - leaseMs)),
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
  async listDuePendingJobIds(limit: number, now: Date = new Date()): Promise<string[]> {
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

  async listUncheckedExpoTickets(
    deliveredBefore: Date,
    limit: number,
  ): Promise<ExpoTicketRecord[]> {
    const rows = await this.jobRepository
      .createQueryBuilder("job")
      .select(["job.id", "job.registrationId", "job.expoTicketId", "job.deliveredAt"])
      .where("job.status = :status", { status: "delivered" })
      .andWhere("job.channel = :channel", { channel: "expo" })
      .andWhere("job.expoTicketId IS NOT NULL")
      .andWhere("job.deliveredAt <= :deliveredBefore", { deliveredBefore })
      .orderBy("job.deliveredAt", "ASC")
      .take(limit)
      .getMany();
    return rows.flatMap((row) =>
      row.expoTicketId && row.deliveredAt
        ? [
            {
              jobId: row.id,
              registrationId: row.registrationId,
              ticketId: row.expoTicketId,
              deliveredAt: row.deliveredAt,
            },
          ]
        : [],
    );
  }

  async markExpoTicketsChecked(jobIds: string[]): Promise<void> {
    if (!jobIds.length) return;
    await this.jobRepository.update({ id: In(jobIds) }, { expoTicketId: null });
  }

  async invalidateRegistration(registrationId: number): Promise<void> {
    await this.registrationRepository.update(
      { id: registrationId, status: "active" },
      { status: "invalid" },
    );
  }

  async hasNewerDueJob(
    job: Pick<SurfaceJobRecord, "id" | "registrationId" | "executeAt">,
    now: Date,
  ): Promise<boolean> {
    const count = await this.jobRepository
      .createQueryBuilder("job")
      .where("job.registrationId = :registrationId", { registrationId: job.registrationId })
      .andWhere("job.id != :id", { id: job.id })
      .andWhere("job.executeAt > :executeAt", { executeAt: job.executeAt })
      .andWhere("job.executeAt <= :now", { now })
      .andWhere("job.status IN (:...statuses)", {
        statuses: ["pending", "processing", "delivered"],
      })
      .getCount();
    return count > 0;
  }

  async expireRegistrations(now: Date): Promise<number[]> {
    const expired = await this.registrationRepository.find({
      where: { status: "active", expiresAt: LessThanOrEqual(now) },
      select: { id: true },
    });
    if (expired.length === 0) return [];
    const ids = expired.map((row) => row.id);
    await this.registrationRepository.update({ id: In(ids) }, { status: "expired" });
    return ids;
  }

  async deleteOldInactiveRegistrations(cutoff: Date): Promise<number> {
    // Ended / invalid / expired rows still hold a push token or Web Push
    // endpoint + keys; purge them after retention (jobs cascade).
    const result = await this.registrationRepository.delete({
      status: In(["ended", "invalid", "expired"]),
      updatedAt: LessThan(cutoff),
    });
    return result.affected ?? 0;
  }

  async deleteOldJobs(cutoff: Date): Promise<number> {
    const result = await this.jobRepository
      .createQueryBuilder()
      .delete()
      .from(SurfacePushJobEntity)
      .where("status IN (:...statuses) AND updatedAt <= :cutoff", {
        statuses: ["delivered", "failed", "cancelled"],
        cutoff,
      })
      .execute();
    return result.affected ?? 0;
  }

  private toRecord(job: SurfacePushJobEntity): SurfaceJobRecord {
    const registration = job.registration;
    return {
      id: job.id,
      registrationId: job.registrationId,
      channel: job.channel,
      phase: job.phase,
      executeAt: job.executeAt,
      staleAt: job.staleAt ?? null,
      payloadJson: job.payloadJson,
      status: job.status,
      attempts: job.attempts,
      lastError: job.lastError ?? null,
      deliveredAt: job.deliveredAt ?? null,
      qstashMessageId: job.qstashMessageId,
      nextAttemptAt: job.nextAttemptAt ?? null,
      expoTicketId: job.expoTicketId ?? null,
      registration: {
        id: registration.id,
        channel: registration.channel,
        target: registration.target,
        status: registration.status,
        expiresAt: registration.expiresAt ?? null,
        lastPushAt: registration.lastPushAt,
      },
    };
  }
}
