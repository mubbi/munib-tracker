import {
  DELIVERY_BATCH_SIZE,
  DISPATCH_TIME_BUDGET_MS,
  EARLY_DELIVERY_TOLERANCE_MS,
  EXPO_RECEIPT_BATCH_SIZE,
  EXPO_RECEIPT_DELAY_MS,
  EXPO_RECEIPT_MAX_AGE_MS,
  MAX_DELIVERY_ATTEMPTS,
  MIN_PUSH_TTL_SECONDS,
  PROCESSING_LEASE_MS,
  RETENTION_MS,
  retryDelayMs,
} from "./constants.js";
import { type ExpoPushReceipt, isDeviceNotRegisteredReceipt } from "./expo.js";
import type {
  SurfaceDeliveryOutcome,
  SurfaceJobRecord,
  SurfaceJobStore,
  SurfaceReceiptStore,
  SurfaceSender,
} from "./types.js";
import { SurfaceDeliveryError } from "./types.js";

export type DeliverSurfaceJobInput = {
  store: SurfaceJobStore;
  senders: Partial<Record<"expo" | "web_push", SurfaceSender>>;
  jobId: string;
  cancelScheduledMessages?: (messageIds: string[]) => Promise<void>;
  now?: Date;
};

function isTerminal(status: SurfaceJobRecord["status"] | undefined): boolean {
  return status === "delivered" || status === "cancelled" || status === "failed";
}

function truncate(message: string): string {
  return message.slice(0, 1_000);
}

/**
 * A retryable failure: back off (`nextAttemptAt`) while attempts remain, else
 * go terminal `failed` so the job stops occupying the head of the due queue.
 * Returns true when the job is now terminal.
 */
function backOffOrFail(job: SurfaceJobRecord, now: Date, reason: string): boolean {
  if (job.attempts >= MAX_DELIVERY_ATTEMPTS) {
    job.status = "failed";
    job.nextAttemptAt = null;
    job.lastError = truncate(`${reason} (gave up after ${job.attempts} attempts)`);
    return true;
  }
  job.status = "pending";
  job.nextAttemptAt = new Date(now.getTime() + retryDelayMs(job.attempts));
  job.lastError = truncate(reason);
  return false;
}

/**
 * Atomically claim and deliver one scheduled surface phase push. Safe for
 * concurrent QStash callbacks and cron.
 *
 * Resolves with the outcome; throws a retryable {@link SurfaceDeliveryError}
 * (→ 503, QStash retries) only while the job is still pending. Once retries are
 * exhausted it resolves `failed`, so QStash stops too.
 */
export async function deliverSurfaceJob(
  input: DeliverSurfaceJobInput,
): Promise<SurfaceDeliveryOutcome> {
  const { store, senders, jobId, cancelScheduledMessages } = input;
  const now = input.now ?? new Date();

  const existing = await store.getJobWithRegistration(jobId);
  // Rescheduling deletes + recreates jobs; a stale QStash callback for a
  // removed row is a no-op success so QStash stops retrying it.
  if (!existing || isTerminal(existing.status)) return "skipped";

  if (existing.executeAt.getTime() > now.getTime() + EARLY_DELIVERY_TOLERANCE_MS) {
    throw new SurfaceDeliveryError(
      "Surface push job arrived before its boundary",
      "TOO_EARLY",
      true,
    );
  }

  // Never 200 while another worker holds the row: if that worker died, QStash
  // would stop retrying and the phase would wait for the lease + next cron.
  if (existing.status === "processing") {
    throw new SurfaceDeliveryError("Surface push job is already in flight", "IN_FLIGHT", true);
  }

  const claimed = await store.claimJob(jobId);
  if (!claimed) {
    const raced = await store.getJobWithRegistration(jobId);
    if (!raced || isTerminal(raced.status)) return "skipped";
    throw new SurfaceDeliveryError("Surface push job is already in flight", "IN_FLIGHT", true);
  }

  const job = await store.getJobWithRegistration(jobId);
  if (!job) {
    throw new SurfaceDeliveryError("Surface push job not found", "NOT_FOUND");
  }

  const registration = job.registration;
  if (registration.status !== "active") {
    job.status = "cancelled";
    job.lastError = "Registration is no longer active";
    await store.saveJob(job);
    return "cancelled";
  }

  if (registration.expiresAt && registration.expiresAt <= now) {
    job.status = "cancelled";
    job.lastError = "Registration expired";
    registration.status = "expired";
    await Promise.all([store.saveJob(job), store.saveRegistration(registration)]);
    return "cancelled";
  }

  // Web Push is a user-visible alert: a late "Mark Salah now" is noise. Expo
  // payloads are silent ongoing-notification corrections and stay useful late.
  const capToStaleAt = job.channel === "web_push" && job.staleAt != null;
  if (capToStaleAt && job.staleAt && job.staleAt <= now) {
    job.status = "cancelled";
    job.lastError = "Phase went stale before delivery";
    await store.saveJob(job);
    return "cancelled";
  }

  const sender = senders[job.channel];
  if (!sender) {
    // The claim counted this attempt, so an unconfigured channel (e.g. VAPID
    // unset) cannot keep a job retrying forever.
    if (backOffOrFail(job, now, `No sender configured for ${job.channel}`)) {
      await store.saveJob(job);
      return "failed";
    }
    await store.saveJob(job);
    throw new SurfaceDeliveryError(`No sender for ${job.channel}`, "NOT_CONFIGURED", true);
  }

  try {
    if (await store.hasNewerDueJob(job, now)) {
      job.status = "cancelled";
      job.lastError = "Superseded by a newer due phase";
      await store.saveJob(job);
      return "cancelled";
    }

    // `claimJob` already counted this attempt (`attempts + 1`).
    const result = await sender.send(registration.target, job.payloadJson, {
      ttlSeconds:
        capToStaleAt && job.staleAt
          ? Math.max(
              MIN_PUSH_TTL_SECONDS,
              Math.floor((job.staleAt.getTime() - now.getTime()) / 1000),
            )
          : undefined,
    });
    if (result.ok) {
      job.status = "delivered";
      job.deliveredAt = now;
      job.lastError = null;
      job.nextAttemptAt = null;
      job.expoTicketId = job.channel === "expo" ? (result.ticketId ?? null) : null;
      registration.lastPushAt = now;
      await Promise.all([store.saveJob(job), store.saveRegistration(registration)]);
      return "delivered";
    }

    if (result.invalidateToken) {
      job.lastError = result.reason;
      job.status = "failed";
      registration.status = "invalid";
      const [, invalidated] = await Promise.all([
        store.saveJob(job),
        store.saveRegistration(registration),
      ]);
      // Re-registered while this push was in flight: that newer registration
      // (and its jobs) wins; the next send re-checks the target.
      if (!invalidated) return "failed";
      const messageIds = await store.cancelPendingForRegistration(
        registration.id,
        "Target invalidated by push provider",
      );
      await cancelScheduledMessages?.(messageIds);
      return "invalidated";
    }

    if (!result.retryable) {
      job.lastError = result.reason;
      job.status = "failed";
      await store.saveJob(job);
      return "failed";
    }

    if (backOffOrFail(job, now, result.reason)) {
      await store.saveJob(job);
      return "failed";
    }
    await store.saveJob(job);
    throw new SurfaceDeliveryError("Transient surface push failure", "TRANSIENT", true);
  } catch (error) {
    if (job.status === "processing") {
      const reason = error instanceof Error ? error.message : String(error);
      const terminal = backOffOrFail(job, now, reason);
      await store.saveJob(job);
      if (terminal) return "failed";
    }
    throw error;
  }
}

export type SurfaceDispatchErrorContext = {
  step: "deliver" | "receipts";
  /** Set for `deliver` errors. */
  jobId?: string;
};

export type DispatchDueSurfaceJobsInput = {
  store: SurfaceJobStore & Partial<SurfaceReceiptStore>;
  senders: Partial<Record<"expo" | "web_push", SurfaceSender>>;
  cancelScheduledMessages?: (messageIds: string[]) => Promise<void>;
  /**
   * Expo receipt fetcher (`fetchExpoPushReceipts`). When set and the store
   * implements {@link SurfaceReceiptStore}, the tick checks receipts and
   * invalidates registrations reported `DeviceNotRegistered`.
   */
  fetchExpoReceipts?: (ticketIds: string[]) => Promise<Map<string, ExpoPushReceipt>>;
  /**
   * Called for every swallowed error (a job that will be retried, a failed
   * receipt fetch). Callers log the job id + error class only — never tokens,
   * endpoints or payloads.
   */
  onError?: (error: unknown, context: SurfaceDispatchErrorContext) => void;
  batchSize?: number;
  /** Stop claiming new jobs after this many ms (default {@link DISPATCH_TIME_BUDGET_MS}). */
  timeBudgetMs?: number;
  now?: Date;
};

export type SurfaceDispatchCounts = Record<SurfaceDeliveryOutcome | "retrying", number>;

export type SurfaceDispatchResult = {
  processed: number;
  cleaned: number;
  outcomes: SurfaceDispatchCounts;
  /** Due jobs left for the next tick because the time budget ran out. */
  deferred: number;
  receipts: { checked: number; invalidated: number };
};

function emptyCounts(): SurfaceDispatchCounts {
  return { delivered: 0, skipped: 0, cancelled: 0, invalidated: 0, failed: 0, retrying: 0 };
}

/**
 * Cron / worker entry: recover leases, deliver a batch, check Expo receipts,
 * expire + purge old rows. One job failing or timing out never stops the rest
 * of the batch or the follow-up steps.
 */
export async function dispatchDueSurfaceJobs(
  input: DispatchDueSurfaceJobsInput,
): Promise<SurfaceDispatchResult> {
  const now = input.now ?? new Date();
  const batchSize = input.batchSize ?? DELIVERY_BATCH_SIZE;
  const budgetMs = input.timeBudgetMs ?? DISPATCH_TIME_BUDGET_MS;
  const startedAt = Date.now();
  const outcomes = emptyCounts();

  await input.store.recoverExpiredLeases(PROCESSING_LEASE_MS, now);
  const dueIds = await input.store.listDuePendingJobIds(batchSize, now);

  let processed = 0;
  for (const jobId of dueIds) {
    // Always make progress, but leave time for the follow-up work below.
    if (processed > 0 && Date.now() - startedAt >= budgetMs) break;
    try {
      outcomes[
        await deliverSurfaceJob({
          store: input.store,
          senders: input.senders,
          jobId,
          cancelScheduledMessages: input.cancelScheduledMessages,
          now,
        })
      ] += 1;
    } catch (error) {
      // Keep processing independent jobs; the job is pending with backoff.
      outcomes.retrying += 1;
      input.onError?.(error, { step: "deliver", jobId });
    }
    processed += 1;
  }

  let receipts = { checked: 0, invalidated: 0 };
  if (input.fetchExpoReceipts) {
    try {
      receipts = await checkExpoSurfaceReceipts({
        store: input.store,
        fetchExpoReceipts: input.fetchExpoReceipts,
        cancelScheduledMessages: input.cancelScheduledMessages,
        now,
      });
    } catch (error) {
      input.onError?.(error, { step: "receipts" });
    }
  }

  const expiredIds = await input.store.expireRegistrations(now);
  for (const registrationId of expiredIds) {
    const messageIds = await input.store.cancelPendingForRegistration(
      registrationId,
      "Registration expired",
    );
    await input.cancelScheduledMessages?.(messageIds);
  }

  const cutoff = new Date(now.getTime() - RETENTION_MS);
  const cleanedJobs = await input.store.deleteOldJobs(cutoff);
  const cleanedRegistrations = await input.store.deleteOldInactiveRegistrations(cutoff);
  return {
    processed,
    cleaned: cleanedJobs + cleanedRegistrations,
    outcomes,
    deferred: dueIds.length - processed,
    receipts,
  };
}

/**
 * JOB-6: `DeviceNotRegistered` usually arrives in the Expo *receipt* (after the
 * FCM/APNs hand-off), not in the synchronous ticket. Check tickets that are at
 * least {@link EXPO_RECEIPT_DELAY_MS} old; invalidate dead registrations and
 * cancel their pending jobs. Tickets older than Expo's receipt retention are
 * dropped unchecked. A fetch failure leaves the tickets for the next tick.
 */
export async function checkExpoSurfaceReceipts(input: {
  store: Partial<SurfaceReceiptStore> & Pick<SurfaceJobStore, "cancelPendingForRegistration">;
  fetchExpoReceipts: (ticketIds: string[]) => Promise<Map<string, ExpoPushReceipt>>;
  cancelScheduledMessages?: (messageIds: string[]) => Promise<void>;
  now?: Date;
  limit?: number;
}): Promise<{ checked: number; invalidated: number }> {
  const { store } = input;
  if (
    !store.listUncheckedExpoTickets ||
    !store.markExpoTicketsChecked ||
    !store.invalidateRegistration
  ) {
    return { checked: 0, invalidated: 0 };
  }
  const now = input.now ?? new Date();
  const tickets = await store.listUncheckedExpoTickets(
    new Date(now.getTime() - EXPO_RECEIPT_DELAY_MS),
    input.limit ?? EXPO_RECEIPT_BATCH_SIZE,
  );
  if (!tickets.length) return { checked: 0, invalidated: 0 };

  const oldest = now.getTime() - EXPO_RECEIPT_MAX_AGE_MS;
  const expired = tickets.filter((ticket) => ticket.deliveredAt.getTime() < oldest);
  const fresh = tickets.filter((ticket) => ticket.deliveredAt.getTime() >= oldest);
  if (expired.length) await store.markExpoTicketsChecked(expired.map((ticket) => ticket.jobId));
  if (!fresh.length) return { checked: 0, invalidated: 0 };

  const receipts = await input.fetchExpoReceipts(fresh.map((ticket) => ticket.ticketId));
  const seen = fresh.filter((ticket) => receipts.has(ticket.ticketId));
  const dead = new Set(
    seen
      .filter((ticket) => isDeviceNotRegisteredReceipt(receipts.get(ticket.ticketId)))
      .map((ticket) => ticket.registrationId),
  );
  for (const registrationId of dead) {
    await store.invalidateRegistration(registrationId);
    const messageIds = await store.cancelPendingForRegistration(
      registrationId,
      "Expo receipt: DeviceNotRegistered",
    );
    await input.cancelScheduledMessages?.(messageIds);
  }
  if (seen.length) await store.markExpoTicketsChecked(seen.map((ticket) => ticket.jobId));
  return { checked: seen.length, invalidated: dead.size };
}
