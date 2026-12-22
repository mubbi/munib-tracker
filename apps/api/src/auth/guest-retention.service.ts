import { GUEST_RETAINED_DATA_COLUMNS } from "@munib-tracker/shared/guest-retention";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, type EntityManager } from "typeorm";
import type { EnvironmentVariables } from "../config/env.schema";
import { CronRunRecorder, recordCronRun } from "../cron-runs/cron-run-recorder.service";
import { UserEntity } from "../database/entities";

const DAY_MS = 86_400_000;

/** A tick runs the sweep at most this often per process. */
export const GUEST_RETENTION_INTERVAL_MS = 60 * 60_000;
/** Guests deleted per statement — keeps each DELETE short. */
export const GUEST_PURGE_BATCH_SIZE = 500;
/** Batches per sweep, so one tick stays bounded inside the cron request. */
export const GUEST_PURGE_MAX_BATCHES = 10;

const quote = (identifier: string) => `"${identifier}"`;

/**
 * Deletes up to `batchSize` unverified guests older than `olderThanDays`, in one
 * statement, and returns how many went. A guest is deleted only when ALL hold:
 *
 * - `accountType = 'guest'`, signed up before the cut-off;
 * - at most one auth session, never refreshed (`rotatedAt` null), created
 *   before the cut-off and whose refresh token has expired — nobody can be
 *   using it, and no request can race the delete into a live session;
 * - no row in any {@link GUEST_RETAINED_DATA_COLUMNS} table (push tokens,
 *   feedback, reports, uploads, sync, circles, OSS failure reports …).
 *
 * The candidate query is the DELETE's own subquery, so eligibility is checked
 * in the same statement that deletes. Remaining dependants (the session, inbox
 * rows, broadcast deliveries) go with the user via `ON DELETE CASCADE`.
 *
 * A person who opened the app once and returns after the purge keeps their
 * local data (guests never sync): the app's expired session falls back to
 * `POST /auth/guest`, which simply creates a fresh guest.
 */
export async function purgeUnverifiedGuests(
  manager: EntityManager,
  now: Date,
  {
    olderThanDays,
    batchSize = GUEST_PURGE_BATCH_SIZE,
  }: { olderThanDays: number; batchSize?: number },
): Promise<number> {
  const cutoff = new Date(now.getTime() - olderThanDays * DAY_MS);
  const candidates = purgeCandidatesQuery(manager).limit(batchSize);
  // A delete builder reports `affected` on both Postgres and SQLite (a raw
  // `manager.query` DELETE does not on better-sqlite3).
  const result = await manager
    .createQueryBuilder()
    .delete()
    .from(UserEntity)
    .where(`"id" IN (${candidates.getQuery()})`)
    .setParameters({ cutoff, now })
    .execute();
  return result.affected ?? 0;
}

/**
 * Ids of deletable guests, oldest first (parameters `:cutoff` and `:now`).
 * Exported so tests can check every retained-data table is guarded.
 */
export function purgeCandidatesQuery(manager: EntityManager) {
  const noRetainedData = GUEST_RETAINED_DATA_COLUMNS.map(
    ({ table, column }) =>
      `NOT EXISTS (SELECT 1 FROM ${quote(table)} WHERE ${quote(table)}.${quote(column)} = "u"."id")`,
  );
  const candidates = manager
    .createQueryBuilder()
    .select('"u"."id"')
    .from(UserEntity, "u")
    .where(`"u"."accountType" = 'guest'`)
    .andWhere(`"u"."createdAt" < :cutoff`)
    .andWhere(
      `NOT EXISTS (SELECT 1 FROM "auth_sessions" "s" WHERE "s"."userId" = "u"."id" AND ("s"."rotatedAt" IS NOT NULL OR "s"."createdAt" >= :cutoff OR "s"."refreshExpiresAt" >= :now))`,
    )
    .andWhere(`(SELECT COUNT(*) FROM "auth_sessions" "s2" WHERE "s2"."userId" = "u"."id") <= 1`);
  for (const condition of noRetainedData) candidates.andWhere(condition);
  return candidates.orderBy('"u"."createdAt"', "ASC");
}

/**
 * Hourly cleanup of unverified guests — crawler renders that pre-date bot
 * filtering on `POST /auth/guest`, plus one-off bounces that left nothing
 * behind. Same definition as the admin console's "unverified guests"
 * (`@munib-tracker/shared/guest-retention`). `GUEST_PURGE_AFTER_DAYS=0` disables it.
 *
 * Driven by the surface-push cron (`POST /surface-push/internal/dispatch-due`)
 * like the circles retention sweep: throttled per process, bounded per tick,
 * idempotent — running it on several instances at once is harmless.
 */
@Injectable()
export class GuestRetentionService {
  private readonly logger = new Logger(GuestRetentionService.name);
  private lastRunAt = 0;
  private running: Promise<number> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @Optional() private readonly cronRuns?: CronRunRecorder,
  ) {}

  /** Throttled entry point for the cron. Never throws. */
  async maybeRun(now: Date = new Date()): Promise<void> {
    if (this.running || now.getTime() - this.lastRunAt < GUEST_RETENTION_INTERVAL_MS) return;
    this.lastRunAt = now.getTime();
    this.running = recordCronRun(this.cronRuns, "api:guest-retention", () => this.run(now));
    try {
      const deleted = await this.running;
      if (deleted > 0) this.logger.log(`deleted ${deleted} unverified guest account(s)`);
    } catch (error) {
      // Logged by class only; retried on the next interval.
      this.logger.warn(
        `guest retention sweep failed: ${error instanceof Error ? error.name : "error"}`,
      );
    } finally {
      this.running = null;
    }
  }

  /** One unthrottled sweep (used by tests). Returns the number of guests deleted. */
  async run(now: Date = new Date()): Promise<number> {
    const olderThanDays = Number(this.config.get("GUEST_PURGE_AFTER_DAYS", { infer: true }));
    if (!Number.isFinite(olderThanDays) || olderThanDays <= 0) return 0;
    let total = 0;
    for (let batch = 0; batch < GUEST_PURGE_MAX_BATCHES; batch++) {
      const deleted = await purgeUnverifiedGuests(this.dataSource.manager, now, { olderThanDays });
      total += deleted;
      if (deleted < GUEST_PURGE_BATCH_SIZE) break;
    }
    return total;
  }
}
