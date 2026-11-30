/**
 * Fixed-window rate limiting with optional Redis (durable across instances)
 * and an in-memory fallback for local/dev when REDIS_URL is unset or Redis is down.
 */

import { HttpException, HttpStatus } from "@nestjs/common";
import { redisNamespace } from "../redis/cacheKeys";
import { getRedisClient } from "../redis/redisClient";

type Bucket = { count: number; resetAt: number };

const memoryBuckets = new Map<string, Bucket>();

/**
 * Sweep expired in-memory buckets once the map grows past this many keys. Keys
 * are per IP / user, so without a sweep a long-lived instance on the memory
 * fallback would keep every client it ever saw.
 */
export const MEMORY_SWEEP_THRESHOLD = 10_000;

export type RateLimitOptions = {
  /** Unique key, e.g. `content-report:user-123`. */
  key: string;
  limit: number;
  windowMs: number;
};

function sweepExpiredBuckets(now: number): void {
  for (const [key, bucket] of memoryBuckets) {
    if (now >= bucket.resetAt) memoryBuckets.delete(key);
  }
}

/** Outcome of counting one request against a window. */
export type RateLimitStatus = {
  limited: boolean;
  /**
   * Whole seconds until the current window frees up (at least 1). Only
   * meaningful when `limited`; it is what a 429 sends as `Retry-After`.
   */
  retryAfterSeconds: number;
};

function secondsUntil(ms: number): number {
  return Math.max(1, Math.ceil(ms / 1000));
}

function memoryHit(key: string, limit: number, windowMs: number): RateLimitStatus {
  const now = Date.now();
  if (memoryBuckets.size >= MEMORY_SWEEP_THRESHOLD) sweepExpiredBuckets(now);
  const bucket = memoryBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { limited: limit < 1, retryAfterSeconds: secondsUntil(windowMs) };
  }
  bucket.count += 1;
  return {
    limited: bucket.count > limit,
    retryAfterSeconds: secondsUntil(bucket.resetAt - now),
  };
}

async function redisHit(key: string, limit: number, windowMs: number): Promise<RateLimitStatus> {
  const redis = getRedisClient();
  if (!redis?.isOpen) {
    throw new Error("Redis unavailable");
  }
  const ttlSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const namespaced = `${redisNamespace()}:rl:${key}`;
  const rawCount = await redis.incr(namespaced);
  const count = typeof rawCount === "number" ? rawCount : Number(rawCount);
  if (count === 1) {
    await redis.expire(namespaced, ttlSeconds);
    return { limited: count > limit, retryAfterSeconds: ttlSeconds };
  }
  if (count <= limit) return { limited: false, retryAfterSeconds: ttlSeconds };
  // INCR + EXPIRE are two round trips: if the instance died between them the
  // key has no TTL and would lock this identity out forever. Self-heal when a
  // caller is refused (cheap — only on the over-quota path). The same TTL read
  // tells the caller how long the window still runs.
  const rawTtl = await redis.ttl(namespaced);
  const remaining = typeof rawTtl === "number" ? rawTtl : Number(rawTtl);
  if (remaining === -1) {
    await redis.expire(namespaced, ttlSeconds);
  }
  return {
    limited: true,
    retryAfterSeconds:
      Number.isFinite(remaining) && remaining > 0 ? Math.min(remaining, ttlSeconds) : ttlSeconds,
  };
}

/**
 * Counts this call against the window and reports whether the caller is over
 * quota and for how long. Falls back to memory if Redis is unset or the Redis
 * call fails.
 */
export async function checkRateLimit(options: RateLimitOptions): Promise<RateLimitStatus> {
  const { key, limit, windowMs } = options;
  if (!getRedisClient()?.isOpen) {
    return memoryHit(key, limit, windowMs);
  }
  try {
    return await redisHit(key, limit, windowMs);
  } catch {
    // Fail open to memory so a Redis outage does not block all requests.
    return memoryHit(key, limit, windowMs);
  }
}

/**
 * Returns `true` when the caller should be rate-limited (over quota).
 * Falls back to memory if Redis is unset or the Redis call fails.
 */
export async function isRateLimited(options: RateLimitOptions): Promise<boolean> {
  return (await checkRateLimit(options)).limited;
}

/**
 * `429 Too Many Requests` that knows when the window frees up. The global
 * `SafeExceptionFilter` turns `retryAfterSeconds` into a `Retry-After` header,
 * which the app client honours (`retryAfterMs` in the api-client mutator).
 */
export class RateLimitExceededException extends HttpException {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/**
 * Seconds until `key`'s current window frees up, WITHOUT counting a request.
 * For limiters that keep their own boolean check (`isRateLimited`) and need the
 * `Retry-After` value once they have decided to refuse. Falls back to the full
 * window when the bucket is unknown (expired meanwhile, or Redis unavailable).
 */
export async function peekRetryAfterSeconds(
  window: Pick<RateLimitOptions, "key" | "windowMs">,
): Promise<number> {
  const fullWindow = secondsUntil(window.windowMs);
  const redis = getRedisClient();
  if (redis?.isOpen) {
    try {
      const rawTtl = await redis.ttl(`${redisNamespace()}:rl:${window.key}`);
      const remaining = typeof rawTtl === "number" ? rawTtl : Number(rawTtl);
      if (Number.isFinite(remaining) && remaining > 0) return Math.min(remaining, fullWindow);
    } catch {
      // Fall through to the memory bucket.
    }
  }
  const bucket = memoryBuckets.get(window.key);
  const remainingMs = bucket ? bucket.resetAt - Date.now() : 0;
  return remainingMs > 0 ? Math.min(secondsUntil(remainingMs), fullWindow) : fullWindow;
}

/**
 * The 429 for a caller a limiter has already refused: same status and body as
 * `new HttpException(message, 429)`, plus the `Retry-After` seconds for
 * `window`. Usage: `throw await rateLimitExceeded("Too many ...", window)`.
 */
export async function rateLimitExceeded(
  message: string,
  window: Pick<RateLimitOptions, "key" | "windowMs">,
): Promise<RateLimitExceededException> {
  return new RateLimitExceededException(message, await peekRetryAfterSeconds(window));
}

/**
 * Throws `429 Too Many Requests` with `message` (and the time until the window
 * frees up) when the caller is over quota. Use from services so every limiter
 * answers the same way.
 */
export async function assertWithinRateLimit(
  options: RateLimitOptions,
  message = "Too many attempts",
): Promise<void> {
  const status = await checkRateLimit(options);
  if (status.limited) {
    throw new RateLimitExceededException(message, status.retryAfterSeconds);
  }
}

/** Test helper — clears in-memory buckets between suites. */
export function resetMemoryRateLimits(): void {
  memoryBuckets.clear();
}
