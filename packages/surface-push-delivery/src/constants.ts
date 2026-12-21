export const DELIVERY_BATCH_SIZE = 50;
export const EARLY_DELIVERY_TOLERANCE_MS = 30_000;
export const PROCESSING_LEASE_MS = 2 * 60_000;
export const RETENTION_MS = 7 * 24 * 60 * 60_000;
export const MAX_PAYLOAD_BYTES = 3_500;
/** Floor for provider TTL so a near-stale phase still gets a delivery window. */
export const MIN_PUSH_TTL_SECONDS = 60;

/**
 * Hard deadline for one Expo Push / Web Push request (and for reading its
 * response). Kept far below {@link PROCESSING_LEASE_MS}: a hung provider call
 * that outlived the lease let a later tick re-claim and re-send the job while
 * the first request could still land (duplicate visible notification).
 */
export const PUSH_REQUEST_TIMEOUT_MS = 10_000;

/** Retryable failures (provider 429/5xx, timeouts, no sender) before a job is terminal `failed`. */
export const MAX_DELIVERY_ATTEMPTS = 8;
/** First retry delay; doubles per attempt up to {@link RETRY_MAX_DELAY_MS}. */
export const RETRY_BASE_DELAY_MS = 30_000;
export const RETRY_MAX_DELAY_MS = 15 * 60_000;

/**
 * A cron tick stops claiming new jobs after this long, so the follow-up work
 * (expiry, receipts, purge, and the API's digest/retention passes) still runs
 * inside the function's time limit. Unclaimed jobs stay due for the next tick.
 */
export const DISPATCH_TIME_BUDGET_MS = 60_000;

/** Expo publishes receipts after FCM/APNs hand-off; check tickets once they are this old. */
export const EXPO_RECEIPT_DELAY_MS = 15 * 60_000;
/** Expo keeps receipts for ~24 h; older tickets are dropped unchecked. */
export const EXPO_RECEIPT_MAX_AGE_MS = 23 * 60 * 60_000;
/** Tickets checked per tick (Expo accepts up to 1,000 ids per request). */
export const EXPO_RECEIPT_BATCH_SIZE = 300;

/** Exponential backoff for the next attempt after `attempts` failures (≥ 1). */
export function retryDelayMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** exponent);
}

/** `lastError` of a job re-queued after its processing lease expired. */
export const RECOVERED_LEASE_ERROR = "Recovered expired processing lease";

/**
 * New state of a `processing` job whose lease expired (the worker died or was
 * killed mid-send). The attempt was already counted when the job was claimed,
 * so recovery honours the same cap and backoff as a failed send: back off, or
 * go terminal `failed` once {@link MAX_DELIVERY_ATTEMPTS} is reached. Stores
 * apply this in `recoverExpiredLeases`.
 */
export function expiredLeaseUpdate(
  attempts: number,
  now: Date,
): { status: "pending" | "failed"; nextAttemptAt: Date | null; lastError: string } {
  if (attempts >= MAX_DELIVERY_ATTEMPTS) {
    return {
      status: "failed",
      nextAttemptAt: null,
      lastError: `Processing lease expired (gave up after ${attempts} attempts)`,
    };
  }
  return {
    status: "pending",
    nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)),
    lastError: RECOVERED_LEASE_ERROR,
  };
}
