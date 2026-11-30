import {
  isRateLimited,
  type RateLimitExceededException,
  rateLimitExceeded,
  resetMemoryRateLimits,
} from "../common/durable-rate-limit";

const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 15 * 60 * 1000;

/** Fixed-window rate limit per user id (10 submissions / 15 min). */
export async function isAppFeedbackRateLimited(userId: string): Promise<boolean> {
  return isRateLimited({
    key: `app-feedback:${userId}`,
    limit: RATE_LIMIT,
    windowMs: RATE_WINDOW_MS,
  });
}

/** The 429 for a user this limiter refused, carrying `Retry-After`. */
export function appFeedbackRateLimitExceeded(
  userId: string,
  message: string,
): Promise<RateLimitExceededException> {
  return rateLimitExceeded(message, { key: `app-feedback:${userId}`, windowMs: RATE_WINDOW_MS });
}

export function resetAppFeedbackRateLimits(): void {
  resetMemoryRateLimits();
}
