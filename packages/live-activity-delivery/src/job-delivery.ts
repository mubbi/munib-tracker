import type { ApnsLiveActivityClient } from "./apns.js";
import {
  DELIVERY_BATCH_SIZE,
  DISPATCH_TIME_BUDGET_MS,
  EARLY_DELIVERY_TOLERANCE_MS,
  MAX_DELIVERY_ATTEMPTS,
  PROCESSING_LEASE_MS,
  RETENTION_MS,
  retryDelayMs,
} from "./constants.js";
import { decryptActivityKitToken } from "./token-crypto.js";
import type {
  LiveActivityDeliveryOutcome,
  LiveActivityJobRecord,
  LiveActivityJobStore,
  LiveActivityTokenRecord,
} from "./types.js";
import { LiveActivityDeliveryError } from "./types.js";

export type DeliverLiveActivityJobInput = {
  store: LiveActivityJobStore;
  apns: ApnsLiveActivityClient;
  encryptionKey: Buffer;
  jobId: string;
  /** Optional cancel hook for QStash message ids returned by the store. */
  cancelScheduledMessages?: (messageIds: string[]) => Promise<void>;
  now?: Date;
};

function isTerminal(status: LiveActivityJobRecord["status"] | undefined): boolean {
  return status === "delivered" || status === "cancelled" || status === "failed";
}

/**
 * A retryable failure: back off (`nextAttemptAt`) while attempts remain, else
 * go terminal `failed` so the job stops occupying the head of the due queue.
 * Returns true when the job is now terminal.
 */
function backOffOrFail(job: LiveActivityJobRecord, now: Date, reason: string): boolean {
  if (job.attempts >= MAX_DELIVERY_ATTEMPTS) {
    job.status = "failed";
    job.nextAttemptAt = null;
    job.lastError = `${reason} (gave up after ${job.attempts} attempts)`.slice(0, 1_000);
    return true;
  }
  job.status = "pending";
  job.nextAttemptAt = new Date(now.getTime() + retryDelayMs(job.attempts));
  job.lastError = reason.slice(0, 1_000);
  return false;
}

async function invalidateActivity(
  store: LiveActivityJobStore,
  job: LiveActivityJobRecord,
  activity: LiveActivityTokenRecord,
  reason: string,
  cancelScheduledMessages: DeliverLiveActivityJobInput["cancelScheduledMessages"],
): Promise<LiveActivityDeliveryOutcome> {
  job.status = "failed";
  job.nextAttemptAt = null;
  activity.status = "invalid";
  const [, invalidated] = await Promise.all([store.saveJob(job), store.saveToken(activity)]);
  // The activity was re-registered (new token, new jobs) while this job was in
  // flight: the dead token is no longer stored, and its new jobs must run.
  if (!invalidated) return "failed";
  const messageIds = await store.cancelPendingForActivity(activity.id, reason);
  await cancelScheduledMessages?.(messageIds);
  return "invalidated";
}

/**
 * Atomically claim and deliver one scheduled ActivityKit update.
 * Safe for concurrent QStash callbacks, cron, and a future Fly worker.
 *
 * Resolves with the outcome. Throws a retryable {@link LiveActivityDeliveryError}
 * (→ 503, QStash retries) only while the job is still pending; once retries are
 * exhausted it resolves `failed`, so QStash stops too. A job that no longer
 * exists (re-registration deletes and recreates jobs) resolves `skipped`.
 */
export async function deliverLiveActivityJob(
  input: DeliverLiveActivityJobInput,
): Promise<LiveActivityDeliveryOutcome> {
  const { store, apns, encryptionKey, jobId, cancelScheduledMessages } = input;
  const now = input.now ?? new Date();

  const existing = await store.getJobWithToken(jobId);
  // A stale QStash callback for a deleted job is a no-op success, so QStash
  // stops retrying it (a 404 would be retried 5 times).
  if (!existing || isTerminal(existing.status)) return "skipped";

  if (existing.executeAt.getTime() > now.getTime() + EARLY_DELIVERY_TOLERANCE_MS) {
    throw new LiveActivityDeliveryError(
      "Live Activity job arrived before its boundary",
      "TOO_EARLY",
      true,
    );
  }

  if (existing.status === "processing") {
    throw new LiveActivityDeliveryError(
      "Live Activity job is already in flight",
      "IN_FLIGHT",
      true,
    );
  }

  const claimed = await store.claimJob(jobId);
  if (!claimed) {
    const raced = await store.getJobWithToken(jobId);
    if (!raced || isTerminal(raced.status)) return "skipped";
    throw new LiveActivityDeliveryError(
      "Live Activity job is already in flight",
      "IN_FLIGHT",
      true,
    );
  }

  const job = await store.getJobWithToken(jobId);
  if (!job) {
    throw new LiveActivityDeliveryError("Live Activity job not found", "NOT_FOUND");
  }

  const activity = job.activityToken;
  if (activity.status !== "active" || activity.expiresAt <= now) {
    job.status = "cancelled";
    job.lastError = "Activity is no longer active";
    await store.saveJob(job);
    return "cancelled";
  }

  try {
    // A retried / late job must not overwrite a newer phase that is already
    // due or on screen — APNs `timestamp` is send time, so ActivityKit would
    // happily accept the stale content-state.
    if (await store.hasNewerDueJob(job, now)) {
      job.status = "cancelled";
      job.lastError = "Superseded by a newer due phase";
      await store.saveJob(job);
      return "cancelled";
    }

    let token: string;
    try {
      token = decryptActivityKitToken(activity.tokenCiphertext, encryptionKey);
    } catch {
      // Not transient: a corrupt row, or the encryption key / JWT_SECRET was
      // rotated. Retrying can never succeed, so stop and invalidate the token.
      job.lastError = "Stored ActivityKit token could not be decrypted";
      return await invalidateActivity(
        store,
        job,
        activity,
        "ActivityKit token could not be decrypted",
        cancelScheduledMessages,
      );
    }

    // `claimJob` already counted this attempt (`attempts + 1`).
    const result = await apns.sendUpdate({
      token,
      environment: activity.apnsEnvironment,
      contentState: JSON.parse(job.contentStateJson) as Record<string, unknown>,
      staleAt: job.staleAt,
      expiresAt: activity.expiresAt,
    });

    if (result.ok) {
      job.status = "delivered";
      job.deliveredAt = now;
      job.lastError = null;
      job.nextAttemptAt = null;
      activity.lastPushAt = now;
      await Promise.all([store.saveJob(job), store.saveToken(activity)]);
      return "delivered";
    }

    job.lastError = `${result.status} ${result.reason}`;
    if (result.invalidateToken) {
      return await invalidateActivity(
        store,
        job,
        activity,
        "APNs invalidated the activity token",
        cancelScheduledMessages,
      );
    }

    if (!result.retryable) {
      job.status = "failed";
      await store.saveJob(job);
      return "failed";
    }

    if (backOffOrFail(job, now, job.lastError)) {
      await store.saveJob(job);
      return "failed";
    }
    await store.saveJob(job);
    throw new LiveActivityDeliveryError("Transient APNs failure", "TRANSIENT_APNS", true);
  } catch (error) {
    if (job.status === "processing") {
      const terminal = backOffOrFail(job, now, errorMessage(error));
      await store.saveJob(job);
      if (terminal) return "failed";
    }
    throw error;
  }
}

export type LiveActivityDispatchErrorContext = { jobId: string };

export type DispatchDueLiveActivityJobsInput = {
  store: LiveActivityJobStore;
  apns: ApnsLiveActivityClient;
  encryptionKey: Buffer;
  cancelScheduledMessages?: (messageIds: string[]) => Promise<void>;
  /**
   * Called for every swallowed per-job error (the job stays pending with
   * backoff). Callers log the job id + error class only — never tokens or
   * content-state.
   */
  onError?: (error: unknown, context: LiveActivityDispatchErrorContext) => void;
  batchSize?: number;
  /** Stop claiming new jobs after this many ms (default {@link DISPATCH_TIME_BUDGET_MS}). */
  timeBudgetMs?: number;
  now?: Date;
};

export type LiveActivityDispatchCounts = Record<LiveActivityDeliveryOutcome | "retrying", number>;

export type LiveActivityDispatchResult = {
  processed: number;
  cleaned: number;
  outcomes: LiveActivityDispatchCounts;
  /** Due jobs left for the next tick because the time budget ran out. */
  deferred: number;
};

/** Cron / Fly worker entry: recover leases, deliver a batch, clean expired tokens. */
export async function dispatchDueLiveActivityJobs(
  input: DispatchDueLiveActivityJobsInput,
): Promise<LiveActivityDispatchResult> {
  const now = input.now ?? new Date();
  const batchSize = input.batchSize ?? DELIVERY_BATCH_SIZE;
  const budgetMs = input.timeBudgetMs ?? DISPATCH_TIME_BUDGET_MS;
  const startedAt = Date.now();
  const outcomes: LiveActivityDispatchCounts = {
    delivered: 0,
    skipped: 0,
    cancelled: 0,
    invalidated: 0,
    failed: 0,
    retrying: 0,
  };

  await input.store.recoverExpiredLeases(PROCESSING_LEASE_MS, now);
  const dueIds = await input.store.listDuePendingJobIds(batchSize, now);

  let processed = 0;
  for (const jobId of dueIds) {
    // Always make progress, but leave time for the cleanup below.
    if (processed > 0 && Date.now() - startedAt >= budgetMs) break;
    try {
      outcomes[
        await deliverLiveActivityJob({
          store: input.store,
          apns: input.apns,
          encryptionKey: input.encryptionKey,
          jobId,
          cancelScheduledMessages: input.cancelScheduledMessages,
          now,
        })
      ] += 1;
    } catch (error) {
      // Keep processing independent jobs; the job is pending with backoff.
      outcomes.retrying += 1;
      input.onError?.(error, { jobId });
    }
    processed += 1;
  }

  const cleaned = await cleanupExpiredLiveActivities({
    store: input.store,
    cancelScheduledMessages: input.cancelScheduledMessages,
    now,
  });

  return { processed, cleaned, outcomes, deferred: dueIds.length - processed };
}

export async function cleanupExpiredLiveActivities(input: {
  store: LiveActivityJobStore;
  cancelScheduledMessages?: (messageIds: string[]) => Promise<void>;
  now?: Date;
}): Promise<number> {
  const now = input.now ?? new Date();
  const expiredIds = await input.store.expireActiveTokens(now);
  for (const activityTokenId of expiredIds) {
    const messageIds = await input.store.cancelPendingForActivity(
      activityTokenId,
      "ActivityKit lifetime expired",
    );
    await input.cancelScheduledMessages?.(messageIds);
  }
  const cutoff = new Date(now.getTime() - RETENTION_MS);
  return input.store.deleteOldExpiredTokens(cutoff);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1_000) : "Unknown error";
}
