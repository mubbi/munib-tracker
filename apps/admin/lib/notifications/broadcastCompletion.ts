import "server-only";
import { type AdminBroadcast, adminBroadcastsTable } from "@munib-tracker/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { type AdminExecutor, getDb } from "@/lib/db";
import type { AudienceQueryOptions } from "./broadcastAudience";

/** Statuses a worker may still claim batches for (anything else is terminal or failed). */
export const BROADCAST_ACTIVE_STATUSES = ["pending", "scheduled", "processing"] as const;

export function isBroadcastTerminal(status: string): boolean {
  return status === "completed" || status === "cancelled";
}

const activeStatus = () => inArray(adminBroadcastsTable.status, [...BROADCAST_ACTIVE_STATUSES]);

export async function loadBroadcast(
  broadcastId: number,
  db: AdminExecutor = getDb(),
): Promise<AdminBroadcast | null> {
  const [row] = await db
    .select()
    .from(adminBroadcastsTable)
    .where(eq(adminBroadcastsTable.id, broadcastId))
    .limit(1);
  return row ?? null;
}

/**
 * The atomic batch claim: advance the cursor from the value this worker read to
 * the last user of its batch — compare-and-set — and mark the broadcast
 * `processing`. Exactly one concurrent worker (wizard loop, a second tab, the
 * cron) can win a given cursor value, so each batch is delivered at most once;
 * the loser gets no row back and skips the batch. A `cancelled` (or `failed`)
 * broadcast can no longer be claimed, so Cancel stops new batches immediately.
 *
 * The cursor moves *before* any push leaves the server: a function timeout or
 * crash mid-batch can lose that batch's pushes but can never re-send them.
 */
export function buildClaimBatchQuery(
  db: AdminExecutor,
  broadcast: Pick<AdminBroadcast, "id" | "cursorUserId">,
  nextCursor: string,
  now: Date,
) {
  return db
    .update(adminBroadcastsTable)
    .set({
      cursorUserId: nextCursor,
      status: "processing",
      startedAt: sql`coalesce(${adminBroadcastsTable.startedAt}, ${now})`,
    })
    .where(
      and(
        eq(adminBroadcastsTable.id, broadcast.id),
        eq(adminBroadcastsTable.cursorUserId, broadcast.cursorUserId),
        activeStatus(),
      ),
    )
    .returning();
}

export async function claimBroadcastBatch(
  broadcast: Pick<AdminBroadcast, "id" | "cursorUserId">,
  nextCursor: string,
  now: Date,
): Promise<AdminBroadcast | null> {
  const [claimed] = await buildClaimBatchQuery(getDb(), broadcast, nextCursor, now);
  return claimed ?? null;
}

/**
 * Undo a claim when the batch failed before anything was delivered (token load
 * or inbox insert error), so a resume re-delivers the whole batch. Only rewinds
 * while the cursor is still ours — if another worker has moved past it, the
 * batch stays skipped rather than risk re-pushing someone else's users.
 */
export async function releaseBroadcastBatchClaim(
  broadcastId: number,
  claimedCursor: string,
  previousCursor: string,
): Promise<boolean> {
  const released = await getDb()
    .update(adminBroadcastsTable)
    .set({ cursorUserId: previousCursor })
    .where(
      and(
        eq(adminBroadcastsTable.id, broadcastId),
        eq(adminBroadcastsTable.cursorUserId, claimedCursor),
      ),
    )
    .returning({ id: adminBroadcastsTable.id });
  return released.length > 0;
}

export type BatchDeliveryCounts = {
  users: number;
  inAppSent: number;
  pushExpoSent: number;
  pushWebSent: number;
  pushFailed: number;
};

/** Add one batch's delivery counters. Never touches status (a Cancel stays a Cancel). */
export async function recordBroadcastBatchProgress(
  broadcastId: number,
  counts: BatchDeliveryCounts,
): Promise<AdminBroadcast | undefined> {
  const [updated] = await getDb()
    .update(adminBroadcastsTable)
    .set({
      usersProcessed: sql`${adminBroadcastsTable.usersProcessed} + ${counts.users}`,
      inAppSent: sql`${adminBroadcastsTable.inAppSent} + ${counts.inAppSent}`,
      pushExpoSent: sql`${adminBroadcastsTable.pushExpoSent} + ${counts.pushExpoSent}`,
      pushWebSent: sql`${adminBroadcastsTable.pushWebSent} + ${counts.pushWebSent}`,
      pushFailed: sql`${adminBroadcastsTable.pushFailed} + ${counts.pushFailed}`,
    })
    .where(eq(adminBroadcastsTable.id, broadcastId))
    .returning();
  return updated;
}

/**
 * Mark completed — only from an active status, so an in-flight batch can never
 * overwrite a Cancel (or a failure) with `completed`. `note` records why a
 * broadcast ended short (e.g. the user-local window closed).
 */
export async function markBroadcastCompleted(
  broadcastId: number,
  fallback: AdminBroadcast,
  note?: string,
): Promise<AdminBroadcast> {
  const [completed] = await getDb()
    .update(adminBroadcastsTable)
    .set({
      status: "completed",
      completedAt: new Date(),
      ...(note ? { errorMessage: note } : {}),
    })
    .where(and(eq(adminBroadcastsTable.id, broadcastId), activeStatus()))
    .returning();
  if (completed) return completed;
  return (await loadBroadcast(broadcastId)) ?? fallback;
}

/** Mark failed — only from an active status (never overwrites cancelled / completed). */
export async function markBroadcastFailed(broadcastId: number, message: string): Promise<void> {
  await getDb()
    .update(adminBroadcastsTable)
    .set({ status: "failed", errorMessage: message.slice(0, 500), completedAt: new Date() })
    .where(and(eq(adminBroadcastsTable.id, broadcastId), activeStatus()));
}

/** Audience options for the cursor pass (immediate / fixed_utc; user_local has its own queries). */
export function audienceOptionsForBroadcast(broadcast: AdminBroadcast): AudienceQueryOptions {
  return {
    audience: broadcast.audience,
    filters: broadcast.filters ?? {},
    dedupeKeyPrefix: broadcast.dedupeKeyPrefix,
  };
}
