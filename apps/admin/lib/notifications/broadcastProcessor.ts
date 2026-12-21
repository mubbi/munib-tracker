import "server-only";
import type { AdminBroadcast } from "@munib-tracker/db/schema";
import { BROADCAST_USER_BATCH_SIZE, isBroadcastScheduleReady } from "@munib-tracker/shared";
import { listAudienceUserIds } from "./broadcastAudience";
import { BATCH_PUSH_BUDGET_MS, type RunBudget } from "./broadcastBudget";
import {
  audienceOptionsForBroadcast,
  claimBroadcastBatch,
  isBroadcastTerminal,
  loadBroadcast,
  markBroadcastCompleted,
  markBroadcastFailed,
  recordBroadcastBatchProgress,
  releaseBroadcastBatchClaim,
} from "./broadcastCompletion";
import { bulkInsertInAppNotifications } from "./broadcastInAppWriter";
import { loadPushTargetsForUsers, prunePushTokens, recordExpoTickets } from "./broadcastPushLoader";
import { userLocalBroadcastSpan, zonePhase } from "./localTime";
import { type PushTargetRow, sendBroadcastPush } from "./pushDelivery";
import {
  claimUserLocalDeliveries,
  listDueUndeliveredUserIds,
  listUndeliveredZoneGroups,
  markUserLocalProcessing,
  releaseUserLocalDeliveries,
} from "./userLocalAudience";

export type BroadcastBatchResult = {
  done: boolean;
  broadcast: AdminBroadcast;
  /** Nothing due right now (schedule / no zone due yet) — try again later. */
  waiting?: boolean;
  /** Another worker claimed this batch first; nothing was sent by this call. */
  contended?: boolean;
};

export { isBroadcastScheduleReady };

/** Error class + message only — never raw provider/driver objects (tokens, endpoints). */
export function describeBroadcastError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`.slice(0, 300);
  return "Unknown error";
}

export class BroadcastBatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BroadcastBatchError";
  }
}

function missedWindowNote(broadcast: AdminBroadcast): string {
  const reached = broadcast.usersProcessed;
  const total = broadcast.totalUsers ?? reached;
  return `Delivery window closed before every user was reached (${reached}/${total}).`;
}

type DeliveryOptions = { pushDeadlineAt?: number };

/**
 * Deliver one already-claimed batch. Phase 1 (token load + inbox insert) sends
 * nothing; if it fails, `release` hands the claim back so a resume re-delivers
 * the batch in full. Phase 2 pushes; past that point the batch is never
 * released or replayed (at most once).
 */
async function deliverClaimedBatch(
  claimed: AdminBroadcast,
  userIds: readonly string[],
  release: () => Promise<unknown>,
  options: DeliveryOptions,
): Promise<AdminBroadcast> {
  const broadcastId = claimed.id;
  let tokenRows: PushTargetRow[] = [];
  let inAppIdsByUserId = new Map<string, number>();
  let pushUserIds: ReadonlySet<string> = new Set(userIds);
  try {
    if (claimed.sendPush) {
      tokenRows = await loadPushTargetsForUsers(userIds, claimed.filters ?? {});
    }
    if (claimed.sendInApp) {
      const inApp = await bulkInsertInAppNotifications(userIds, claimed);
      inAppIdsByUserId = inApp.idsByUserId;
      // Only users whose inbox row THIS batch inserted get the push.
      pushUserIds = new Set(inApp.insertedUserIds);
    }
  } catch (err) {
    const message = describeBroadcastError(err);
    await release();
    await markBroadcastFailed(broadcastId, message);
    throw new BroadcastBatchError(message);
  }

  try {
    let pushStats = {
      expoSent: 0,
      webSent: 0,
      failed: 0,
      invalidTokens: [] as string[],
      expoTickets: [] as { token: string; ticketId: string }[],
    };
    if (claimed.sendPush) {
      pushStats = await sendBroadcastPush(
        tokenRows.filter((row) => pushUserIds.has(row.userId)),
        {
          title: claimed.title,
          body: claimed.body,
          subtitle: claimed.subtitle ?? undefined,
          routeData: { ...(claimed.routeData ?? {}), broadcastId: claimed.id },
          collapseId: claimed.dedupeKeyPrefix,
          inAppIdsByUserId: claimed.sendInApp ? inAppIdsByUserId : undefined,
        },
        { deadlineAt: options.pushDeadlineAt ?? Date.now() + BATCH_PUSH_BUDGET_MS },
      );
      await prunePushTokens(pushStats.invalidTokens);
      await recordExpoTickets(pushStats.expoTickets);
    }

    return (
      (await recordBroadcastBatchProgress(broadcastId, {
        users: userIds.length,
        inAppSent: claimed.sendInApp ? inAppIdsByUserId.size : 0,
        pushExpoSent: pushStats.expoSent,
        pushWebSent: pushStats.webSent,
        pushFailed: pushStats.failed,
      })) ?? claimed
    );
  } catch (err) {
    const message = describeBroadcastError(err);
    await markBroadcastFailed(broadcastId, message);
    throw new BroadcastBatchError(message);
  }
}

/**
 * Process the next batch for a broadcast. Safe to call repeatedly — and
 * concurrently from the wizard loop, other tabs and the cron — until `done`:
 * every batch is claimed atomically before delivery, so a user is pushed by
 * exactly one caller, at most once.
 */
export async function processBroadcastBatch(
  broadcastId: number,
  options: { now?: Date; pushDeadlineAt?: number } = {},
): Promise<BroadcastBatchResult> {
  const broadcast = await loadBroadcast(broadcastId);
  if (!broadcast) {
    throw new BroadcastBatchError("Broadcast not found");
  }
  if (isBroadcastTerminal(broadcast.status)) {
    return { done: true, broadcast };
  }
  if (broadcast.status === "failed") {
    throw new BroadcastBatchError(broadcast.errorMessage ?? "Broadcast failed");
  }

  const now = options.now ?? new Date();
  if (!isBroadcastScheduleReady(broadcast, now)) {
    return { done: false, broadcast, waiting: true };
  }

  if (broadcast.scheduleMode === "user_local") {
    return processUserLocalBatch(broadcast, now, options);
  }

  // immediate / fixed_utc: one ascending pass, claimed by cursor compare-and-set.
  const audienceOpts = audienceOptionsForBroadcast(broadcast);
  const userIds = await listAudienceUserIds(
    audienceOpts,
    broadcast.cursorUserId,
    BROADCAST_USER_BATCH_SIZE,
  );

  if (userIds.length === 0) {
    // Cursor reached the end of the audience — every user was claimed by some batch.
    // (Push-only broadcasts write no inbox rows, so completion is cursor-based.)
    const completed = await markBroadcastCompleted(broadcastId, broadcast);
    return { done: true, broadcast: completed };
  }

  const lastUserId = userIds.at(-1) ?? broadcast.cursorUserId;
  const claimed = await claimBroadcastBatch(broadcast, lastUserId, now);
  if (!claimed) {
    // Lost the race (or the broadcast was cancelled meanwhile): never deliver this batch.
    const fresh = (await loadBroadcast(broadcastId)) ?? broadcast;
    return { done: isBroadcastTerminal(fresh.status), contended: true, broadcast: fresh };
  }

  const updated = await deliverClaimedBatch(
    claimed,
    userIds,
    () => releaseBroadcastBatchClaim(broadcastId, lastUserId, broadcast.cursorUserId),
    options,
  );

  const more = await listAudienceUserIds(audienceOpts, lastUserId, 1);
  if (more.length === 0) {
    const completed = await markBroadcastCompleted(broadcastId, updated);
    return { done: true, broadcast: completed };
  }
  return { done: false, broadcast: updated };
}

/**
 * `user_local`: each user receives the broadcast when the scheduled wall-clock
 * time arrives in their own zone (`push_tokens."timeZone"`, UTC when unknown).
 * The broadcast stays `processing` while zones come due over ~26 h; each run
 * delivers only users whose zone is due now and who have no delivery claim yet,
 * and it completes once nobody is left or every zone's window has closed.
 */
async function processUserLocalBatch(
  broadcast: AdminBroadcast,
  now: Date,
  options: DeliveryOptions,
): Promise<BroadcastBatchResult> {
  const wall = broadcast.scheduledWallClock;
  if (!wall) {
    await markBroadcastFailed(broadcast.id, "User-local broadcast has no scheduled wall clock");
    throw new BroadcastBatchError("User-local broadcast has no scheduled wall clock");
  }
  const span = userLocalBroadcastSpan(wall);
  if (now.getTime() < span.opensAt.getTime()) {
    return { done: false, broadcast, waiting: true };
  }

  const groups = await listUndeliveredZoneGroups(broadcast);
  if (groups.length === 0) {
    const completed = await markBroadcastCompleted(broadcast.id, broadcast);
    return { done: true, broadcast: completed };
  }

  const phases = groups.map((group) => ({ ...group, phase: zonePhase(wall, group.timeZone, now) }));
  const dueZones = phases.filter((g) => g.phase === "due").map((g) => g.timeZone);
  if (dueZones.length === 0) {
    if (phases.every((g) => g.phase === "closed") || now.getTime() > span.closesAt.getTime()) {
      // Every remaining user's window has passed: finish instead of staying `processing`.
      const completed = await markBroadcastCompleted(
        broadcast.id,
        broadcast,
        missedWindowNote(broadcast),
      );
      return { done: true, broadcast: completed };
    }
    return { done: false, broadcast, waiting: true };
  }

  const candidates = await listDueUndeliveredUserIds(
    broadcast,
    dueZones,
    BROADCAST_USER_BATCH_SIZE,
  );
  if (candidates.length === 0) {
    return { done: false, broadcast, waiting: true };
  }

  const processing = await markUserLocalProcessing(broadcast, now);
  if (!processing) {
    const fresh = (await loadBroadcast(broadcast.id)) ?? broadcast;
    return { done: isBroadcastTerminal(fresh.status), contended: true, broadcast: fresh };
  }

  // Per-user claim: only users THIS call inserted a delivery row for are sent.
  const claimedUserIds = await claimUserLocalDeliveries(broadcast.id, candidates);
  if (claimedUserIds.length === 0) {
    const fresh = (await loadBroadcast(broadcast.id)) ?? broadcast;
    return { done: isBroadcastTerminal(fresh.status), contended: true, broadcast: fresh };
  }

  const updated = await deliverClaimedBatch(
    processing,
    claimedUserIds,
    () => releaseUserLocalDeliveries(broadcast.id, claimedUserIds),
    options,
  );
  return { done: false, broadcast: updated };
}

export type BroadcastRunResult = BroadcastBatchResult & { batches: number };

/**
 * Run batches for one broadcast while the budget allows a worst-case batch.
 * Stops on done / waiting; a contended batch just moves on to the next one.
 */
export async function runBroadcastWithinBudget(
  broadcastId: number,
  budget: RunBudget,
): Promise<BroadcastRunResult> {
  let batches = 0;
  let result = await processBroadcastBatch(broadcastId, { pushDeadlineAt: budget.pushDeadline() });
  batches += 1;
  while (!result.done && result.waiting !== true && budget.canStartBatch()) {
    result = await processBroadcastBatch(broadcastId, { pushDeadlineAt: budget.pushDeadline() });
    batches += 1;
  }
  return { ...result, batches };
}
