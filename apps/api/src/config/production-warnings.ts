import { type EnvironmentVariables, NodeEnvironment } from "./env.schema";

/** Cron bearer secrets shorter than this are flagged at boot in production. */
export const MIN_RECOMMENDED_CRON_SECRET_LENGTH = 32;

/** Access tokens that live longer than this are flagged at boot in production. */
export const MAX_RECOMMENDED_ACCESS_TTL_SECONDS = 60 * 60;

/** Ceiling `TokenService` applies to `JWT_ACCESS_TTL` (an access token is not a refresh token). */
export const MAX_ACCESS_TTL_SECONDS = 24 * 60 * 60;

const DURATION_RE = /^(\d+)\s*(s|m|h|d)$/i;
const UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86_400 } as const;

/**
 * Parses the `JWT_ACCESS_TTL` form this API documents: `<n>s|m|h|d` (e.g.
 * `15m`). Returns `null` for anything else - including a bare number, which
 * `jsonwebtoken` would read as milliseconds.
 */
export function parseDurationSeconds(value: string | undefined): number | null {
  const trimmed = value?.trim() ?? "";
  const match = DURATION_RE.exec(trimmed);
  if (!match) return null;
  const unit = (match[2] as string).toLowerCase() as keyof typeof UNIT_SECONDS;
  return Number(match[1]) * UNIT_SECONDS[unit];
}

/** Lifetime `TokenService` signs with when `JWT_ACCESS_TTL` is unset or unusable. */
export const DEFAULT_ACCESS_TTL_SECONDS = 15 * 60;

// `jsonwebtoken` 9 reads a string `expiresIn` with `ms` 2.x: this is that
// grammar (100-char limit, optional sign/decimal, spaces before the unit, no
// unit = milliseconds). Kept in lockstep by a parity test against the signer.
const SIGNER_DURATION_RE =
  /^(-?(?:\d+)?\.?\d+) *(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)?$/i;

/** Milliseconds per unit, as `ms` 2.x defines them (a year is 365.25 days). */
function signerUnitMs(unit: string): number | undefined {
  const lower = unit.toLowerCase();
  if (/^(?:milliseconds?|msecs?|ms)$/.test(lower)) return 1;
  if (/^(?:years?|yrs?|y)$/.test(lower)) return 31_557_600_000;
  if (/^(?:weeks?|w)$/.test(lower)) return 604_800_000;
  if (/^(?:days?|d)$/.test(lower)) return 86_400_000;
  if (/^(?:hours?|hrs?|h)$/.test(lower)) return 3_600_000;
  if (/^(?:minutes?|mins?|m)$/.test(lower)) return 60_000;
  if (/^(?:seconds?|secs?|s)$/.test(lower)) return 1000;
  return undefined;
}

/**
 * Whole seconds a token signed with `expiresIn: value` would live, read with
 * the same grammar as the signer (`jsonwebtoken` → `ms`), so no accepted form
 * (`1y`, `2w`, `30 days`, a bare millisecond count …) escapes the cap. Leading
 * and trailing whitespace is ignored (the caller signs the normalised value).
 * Returns `null` when the signer would reject the value or the token would not
 * outlive the second it was issued in (zero, negative, sub-second).
 */
export function parseSignerDurationSeconds(value: string | undefined): number | null {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length === 0 || trimmed.length > 100) return null;
  const match = SIGNER_DURATION_RE.exec(trimmed);
  if (!match) return null;
  const unitMs = signerUnitMs(match[2] ?? "ms");
  if (unitMs === undefined) return null;
  const seconds = Math.floor((Number.parseFloat(match[1] ?? "") * unitMs) / 1000);
  return Number.isFinite(seconds) && seconds >= 1 ? seconds : null;
}

export interface ResolvedAccessTtl {
  /** Lifetime to sign with, in whole seconds: always within 1 … `MAX_ACCESS_TTL_SECONDS`. */
  seconds: number;
  /** `default` = unset or unusable value; `capped` = above the 24h ceiling. */
  source: "configured" | "capped" | "default";
}

/** The access-token lifetime `TokenService` signs with for a `JWT_ACCESS_TTL` value. */
export function resolveAccessTtl(value: string | undefined): ResolvedAccessTtl {
  const seconds = parseSignerDurationSeconds(value);
  if (seconds === null) return { seconds: DEFAULT_ACCESS_TTL_SECONDS, source: "default" };
  if (seconds > MAX_ACCESS_TTL_SECONDS)
    return { seconds: MAX_ACCESS_TTL_SECONDS, source: "capped" };
  return { seconds, source: "configured" };
}

type WarningEnv = Pick<
  EnvironmentVariables,
  | "NODE_ENV"
  | "REDIS_URL"
  | "JWT_ACCESS_TTL"
  | "LIVE_ACTIVITY_CRON_SECRET"
  | "SURFACE_PUSH_CRON_SECRET"
  | "AUTH_TV_LEGACY_PAIRING"
  | "TRUST_PROXY_HOPS"
> & {
  /** Set by Vercel at build and run time (`process.env.VERCEL`). */
  VERCEL?: string;
};

/**
 * Production configuration that is unsafe-but-bootable. These are warnings, not
 * boot failures: the deployed environment is not visible from the repository,
 * so refusing to start could take a working deployment down.
 */
export function collectProductionWarnings(env: Partial<WarningEnv>): string[] {
  if (env.NODE_ENV !== NodeEnvironment.Production) return [];
  const warnings: string[] = [];

  if (!env.REDIS_URL?.trim()) {
    warnings.push(
      "REDIS_URL is not set: rate limits (sign-in, guest creation, TV pairing polls, invite joins, uploads) " +
        "and the TV pairing store are PER INSTANCE and reset on every cold start. On a multi-instance / " +
        "serverless host they do not hold, and a TV pairing claimed on one instance may not be visible to " +
        "another. Set REDIS_URL to make them shared and durable.",
    );
  }

  // Off Vercel with no TRUST_PROXY_HOPS, `clientIp` keys rate limits on the TCP
  // peer and ignores X-Forwarded-For. Behind a reverse proxy that peer is the
  // proxy, so every client would share one rate-limit bucket.
  if (!env.VERCEL?.trim() && env.TRUST_PROXY_HOPS === undefined) {
    warnings.push(
      "TRUST_PROXY_HOPS is not set and this is not Vercel: per-IP rate limits key on the TCP peer " +
        "address and ignore X-Forwarded-For. Behind a reverse proxy / load balancer every client then " +
        "shares the proxy's address (one rate-limit bucket for everyone). Set TRUST_PROXY_HOPS to the " +
        "number of trusted proxy hops, or 0 if clients connect to the API directly.",
    );
  }

  if (env.AUTH_TV_LEGACY_PAIRING === true) {
    warnings.push(
      "AUTH_TV_LEGACY_PAIRING is on: TV pairings can be created without a poll secret, so anyone who " +
        "sees (or is sent) the code on the TV screen can collect the signed-in session. Turn it off " +
        "once the TV builds that need it have updated.",
    );
  }

  for (const name of ["LIVE_ACTIVITY_CRON_SECRET", "SURFACE_PUSH_CRON_SECRET"] as const) {
    const secret = env[name]?.trim();
    if (secret && secret.length < MIN_RECOMMENDED_CRON_SECRET_LENGTH) {
      warnings.push(
        `${name} is shorter than ${MIN_RECOMMENDED_CRON_SECRET_LENGTH} characters: use a long random value ` +
          "(for example `openssl rand -base64 32`); a short bearer secret can be guessed.",
      );
    }
  }

  const accessTtl = parseDurationSeconds(env.JWT_ACCESS_TTL);
  if (accessTtl === null) {
    // Report what TokenService will actually sign with for this value.
    const resolved = resolveAccessTtl(env.JWT_ACCESS_TTL);
    const outcome =
      resolved.source === "default"
        ? "it is unusable, so access tokens fall back to the 15m default"
        : resolved.source === "capped"
          ? "it is read as more than 24h and capped at 24h"
          : `it is read as ${resolved.seconds}s`;
    warnings.push(
      `JWT_ACCESS_TTL is not a plain duration (use e.g. 15m or 1h): ${outcome}. ` +
        "Access tokens should live minutes.",
    );
  } else if (accessTtl > MAX_ACCESS_TTL_SECONDS) {
    warnings.push(
      `JWT_ACCESS_TTL is ${env.JWT_ACCESS_TTL}: capped at 24h. Access tokens should live minutes ` +
        "(15m default); the refresh token carries the long session.",
    );
  } else if (accessTtl > MAX_RECOMMENDED_ACCESS_TTL_SECONDS) {
    warnings.push(
      `JWT_ACCESS_TTL is ${env.JWT_ACCESS_TTL}: access tokens should live minutes (15m default); ` +
        "the refresh token carries the long session.",
    );
  }

  return warnings;
}
