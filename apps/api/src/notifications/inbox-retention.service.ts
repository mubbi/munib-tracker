import { CRON_RUN_RETENTION_DAYS, inboxRetentionCutoffs } from "@munib-tracker/shared/admin-ops";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, LessThan, type Repository } from "typeorm";
import { CronRunRecorder, recordCronRun } from "../cron-runs/cron-run-recorder.service";
import { CronRunEntity, InAppNotificationEntity } from "../database/entities";

/** A tick runs the sweep at most this often per process. */
export const INBOX_RETENTION_INTERVAL_MS = 60 * 60_000;
/** Inbox rows deleted per batch. */
export const INBOX_PURGE_BATCH_SIZE = 1000;
/** Batches per sweep, so one tick stays bounded inside the cron request. */
export const INBOX_PURGE_MAX_BATCHES = 10;

const DAY_MS = 86_400_000;

export type InboxRetentionResult = { inboxDeleted: number; cronRunsDeleted: number };

/**
 * D81 inbox retention: deletes in-app inbox rows that were read and are older
 * than `INBOX_READ_RETENTION_DAYS`, and every row older than
 * `INBOX_UNREAD_RETENTION_DAYS` (`@munib-tracker/shared/admin-ops`). Broadcast
 * open / click totals are counters on `admin_broadcasts`, so no stats are lost.
 * Also prunes `cron_runs` (admin + API) older than `CRON_RUN_RETENTION_DAYS`.
 *
 * Driven by the surface-push cron (`POST /surface-push/internal/dispatch-due`)
 * like the guest and circles retention sweeps: throttled per process, bounded
 * per tick, idempotent (deletes by cut-off only). Cut-offs are computed here and
 * sent as parameters — never SQL `now()` against these UTC columns.
 */
@Injectable()
export class InboxRetentionService {
  private readonly logger = new Logger(InboxRetentionService.name);
  private lastRunAt = 0;
  private running: Promise<InboxRetentionResult> | null = null;

  constructor(
    @InjectRepository(InAppNotificationEntity)
    private readonly inbox: Repository<InAppNotificationEntity>,
    @InjectRepository(CronRunEntity)
    private readonly cronRunRows: Repository<CronRunEntity>,
    @Optional() private readonly cronRuns?: CronRunRecorder,
  ) {}

  /** Throttled entry point for the cron. Never throws. */
  async maybeRun(now: Date = new Date()): Promise<void> {
    if (this.running || now.getTime() - this.lastRunAt < INBOX_RETENTION_INTERVAL_MS) return;
    this.lastRunAt = now.getTime();
    this.running = recordCronRun(this.cronRuns, "api:inbox-retention", () => this.run(now));
    try {
      const { inboxDeleted, cronRunsDeleted } = await this.running;
      if (inboxDeleted > 0 || cronRunsDeleted > 0) {
        this.logger.log(
          `deleted ${inboxDeleted} inbox row(s) and ${cronRunsDeleted} cron run row(s)`,
        );
      }
    } catch (error) {
      // Logged by class only; retried on the next interval.
      this.logger.warn(
        `inbox retention sweep failed: ${error instanceof Error ? error.name : "error"}`,
      );
    } finally {
      this.running = null;
    }
  }

  /** One unthrottled sweep (used by tests). */
  async run(now: Date = new Date()): Promise<InboxRetentionResult> {
    const { readBefore, allBefore } = inboxRetentionCutoffs(now);
    let inboxDeleted = 0;
    for (let batch = 0; batch < INBOX_PURGE_MAX_BATCHES; batch++) {
      const rows = await this.inbox
        .createQueryBuilder("n")
        .select("n.id", "id")
        .where('(n."readAt" IS NOT NULL AND n."createdAt" < :readBefore)', { readBefore })
        .orWhere('n."createdAt" < :allBefore', { allBefore })
        .orderBy("n.id", "ASC")
        .limit(INBOX_PURGE_BATCH_SIZE)
        .getRawMany<{ id: number }>();
      if (rows.length === 0) break;
      const result = await this.inbox.delete({ id: In(rows.map((row) => Number(row.id))) });
      inboxDeleted += result.affected ?? rows.length;
      if (rows.length < INBOX_PURGE_BATCH_SIZE) break;
    }

    const cronCutoff = new Date(now.getTime() - CRON_RUN_RETENTION_DAYS * DAY_MS);
    const pruned = await this.cronRunRows.delete({ startedAt: LessThan(cronCutoff) });
    return { inboxDeleted, cronRunsDeleted: pruned.affected ?? 0 };
  }
}
