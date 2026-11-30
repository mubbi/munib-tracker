import { timingSafeEqual } from "node:crypto";
import { UnauthorizedException } from "@nestjs/common";

function padded(value: Buffer, length: number): Buffer {
  const out = Buffer.alloc(length);
  value.copy(out);
  return out;
}

/**
 * Constant-time string comparison. Both sides are zero-padded to the longer
 * length so `timingSafeEqual` always runs over the full input (no early exit on
 * a length mismatch); the length check comes after, so a zero-padded prefix
 * never matches. No hashing — these are secrets compared in memory, not stored.
 */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  const length = Math.max(left.length, right.length);
  const same = timingSafeEqual(padded(left, length), padded(right, length));
  return same && left.length === right.length;
}

/**
 * Guards an internal cron endpoint with `Authorization: Bearer <secret>`.
 * `label` names the job in the 401 messages (label "surface push" → "Surface
 * push cron is not configured" / "Invalid surface push cron secret"). An unset
 * secret refuses every call so a missing env var can never open the endpoint.
 */
export function assertCronSecret(
  authorization: string | undefined,
  configuredSecret: string | undefined,
  label: string,
): void {
  const secret = configuredSecret?.trim();
  if (!secret) {
    const title = label.charAt(0).toUpperCase() + label.slice(1);
    throw new UnauthorizedException(`${title} cron is not configured`);
  }
  if (!authorization || !safeEqual(authorization, `Bearer ${secret}`)) {
    throw new UnauthorizedException(`Invalid ${label} cron secret`);
  }
}
