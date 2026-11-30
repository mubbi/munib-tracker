import "server-only";
import { adminBroadcastsTable } from "@munib-tracker/db/schema";
import { BROADCAST_CRON_LIMIT } from "@munib-tracker/shared";
import { asc, sql } from "drizzle-orm";
import { type AdminExecutor, getDb } from "@/lib/db";
import { CRON_ROUTE_MAX_DURATION_S, createRunBudget, type RunBudget } from "./broadcastBudget";
import { describeBroadcastError, runBroadcastWithinBudget } from "./broadcastProcessor";
import { UTC_OFFSET_RANGE_MINUTES } from "./localTime";

/**
 * Due broadcasts, oldest schedule first (immediate sends — no `scheduled_at` —
 * ahead of scheduled ones, then by id), so a backlog is drained in order and new
 * rows are never starved by old ones. `user_local` rows are picked from the
 * moment the first zone can be due until every zone's window has closed (~26 h)
 * — runs where no zone is due return immediately — and are then finalised.
 */
export function buildDueBroadcastsQuery(db: AdminExecutor, now: Date, limit: number) {
  // A user_local broadcast opens when the first zone (UTC+14) reaches its wall
  // clock; `scheduled_at` stores that wall clock read as UTC.
  const userLocalOpensBy = new Date(now.getTime() + UTC_OFFSET_RANGE_MINUTES.max * 60_000);
  return db
    .select({ id: adminBroadcastsTable.id })
    .from(adminBroadcastsTable)
    .where(
      sql`${adminBroadcastsTable.status} in ('scheduled', 'processing', 'pending')
        and (
          ${adminBroadcastsTable.scheduleMode} = 'immediate'
          or (
            ${adminBroadcastsTable.scheduleMode} = 'user_local'
            and (${adminBroadcastsTable.scheduledAt} is null
              or ${adminBroadcastsTable.scheduledAt} <= ${userLocalOpensBy})
          )
          or (
            ${adminBroadcastsTable.scheduleMode} = 'fixed_utc'
            and ${adminBroadcastsTable.scheduledAt} <= ${now}
          )
        )`,
    )
    .orderBy(sql`${adminBroadcastsTable.scheduledAt} asc nulls first`, asc(adminBroadcastsTable.id))
    .limit(limit);
}

/**
 * Rows picked per run. Higher than the shared default because `user_local`
 * broadcasts now stay active for ~26 h; their idle runs are a couple of cheap
 * queries, and the run budget still bounds the total work.
 */
export const CRON_PICK_LIMIT = Math.max(BROADCAST_CRON_LIMIT, 20);

export type DueBroadcastsResult = { processed: number[]; failed: number[] };

/**
 * Process due broadcasts (scheduled, user-local, and stuck immediate sends)
 * within the cron's time budget. Batches are claimed atomically, so running
 * alongside the wizard's manual loop never double-sends. One failing broadcast
 * doesn't stop the others; failures are reported after the rest ran.
 */
export async function processDueBroadcasts(
  options: { limit?: number; budget?: RunBudget; now?: Date } = {},
): Promise<number[]> {
  const result = await processDueBroadcastsDetailed(options);
  if (result.failed.length > 0) {
    throw new Error(`Broadcast processing failed for ids: ${result.failed.join(", ")}`);
  }
  return result.processed;
}

export async function processDueBroadcastsDetailed(
  options: { limit?: number; budget?: RunBudget; now?: Date } = {},
): Promise<DueBroadcastsResult> {
  const budget = options.budget ?? createRunBudget(CRON_ROUTE_MAX_DURATION_S);
  const rows = await buildDueBroadcastsQuery(
    getDb(),
    options.now ?? new Date(),
    options.limit ?? CRON_PICK_LIMIT,
  );

  const processed: number[] = [];
  const failed: number[] = [];
  for (const row of rows) {
    if (!budget.canStartBatch()) break;
    try {
      await runBroadcastWithinBudget(row.id, budget);
      processed.push(row.id);
    } catch (err) {
      console.error("[admin broadcasts] cron batch failed:", row.id, describeBroadcastError(err));
      failed.push(row.id);
    }
  }
  return { processed, failed };
}
