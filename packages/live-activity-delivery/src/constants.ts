/** ActivityKit practical lifetime used when scheduling / expiring registrations. */
export const ACTIVITY_LIFETIME_MS = 7 * 60 * 60_000 + 45 * 60_000;

/** Soft APNs content-state budget (bytes) before rejecting registration. */
export const MAX_CONTENT_STATE_BYTES = 3_500;

/** Jobs drained per cron / worker poll tick. */
export const DELIVERY_BATCH_SIZE = 50;

/**
 * Reclaim `processing` jobs whose lease expired (crash / Vercel kill). Keep
 * this short: a timed-out QStash callback used to 200 on the retry while the
 * row stayed `processing`, leaving the lock screen at 00:00 until cron.
 */
export const PROCESSING_LEASE_MS = 60_000;

/** Delete expired token rows after this retention window. */
export const RETENTION_MS = 7 * 86_400_000;

/**
 * Allow QStash to deliver slightly early. notBefore is second-precision and
 * the adhan flip is scheduled with a ~20s lead; a tight 30s window 503'd
 * legitimate wake-ups and burned QStash retries before prayer time.
 */
export const EARLY_DELIVERY_TOLERANCE_MS = 90_000;

/** Retryable failures (APNs 429/5xx, network, timeouts) before a job is terminal `failed`. */
export const MAX_DELIVERY_ATTEMPTS = 8;
/** First retry delay; doubles per attempt up to {@link RETRY_MAX_DELAY_MS}. */
export const RETRY_BASE_DELAY_MS = 30_000;
export const RETRY_MAX_DELAY_MS = 15 * 60_000;

/**
 * Per-request APNs deadline. Well under {@link PROCESSING_LEASE_MS} so a stalled
 * stream can't outlive the lease and get re-sent by a later tick.
 */
export const APNS_REQUEST_TIMEOUT_MS = 15_000;

/**
 * A cron tick stops claiming new jobs after this long so token expiry and
 * cleanup still run inside the function's time limit.
 */
export const DISPATCH_TIME_BUDGET_MS = 60_000;

/** Exponential backoff for the next attempt after `attempts` failures (at least 1). */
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
