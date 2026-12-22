/**
 * Pure helpers for the operational cards on `/platform`: Redis key builders
 * that mirror the API's key layout, quota maths, and CDN probe shaping. No
 * Redis / DB / network imports — the readers live in `lib/redis/ops-stats.ts`,
 * `lib/queries/platform-ops.ts` and `lib/platform.ts`.
 */

/**
 * Per-identity auth limiters — mirrors `AUTH_RATE_LIMITS` in
 * `apps/api/src/auth/auth-rate-limit.ts` (limit per window). Keep in step: a
 * kind missing here is simply not shown; a changed limit only skews the
 * "at limit" count.
 */
export const AUTH_LIMITERS = {
  guest: { limit: 30, window: "1 h", label: "Guest session (per device)" },
  "guest-create": { limit: 60, window: "1 h", label: "New guest accounts (per IP)" },
  refresh: { limit: 60, window: "15 min", label: "Token refresh" },
  oauth: { limit: 30, window: "1 h", label: "OAuth sign-in" },
  "delete-account": { limit: 3, window: "15 min", label: "Delete account" },
  "reset-app-data": { limit: 3, window: "15 min", label: "Reset app data" },
  "tv-pair-create": { limit: 20, window: "1 h", label: "TV pairing: create" },
  "tv-pair-poll": { limit: 120, window: "15 min", label: "TV pairing: poll" },
  "tv-pair-claim": { limit: 30, window: "1 h", label: "TV pairing: claim" },
} as const satisfies Record<string, { limit: number; window: string; label: string }>;

export type AuthLimiterKind = keyof typeof AUTH_LIMITERS;

/** `mt:<REDIS_KEY_PREFIX | NODE_ENV | development>` — same rule as the API's `redisNamespace()`. */
export function redisNamespaceFrom(env: { REDIS_KEY_PREFIX?: string; NODE_ENV?: string }): string {
  const segment = env.REDIS_KEY_PREFIX?.trim() || env.NODE_ENV || "development";
  return `mt:${segment}`;
}

/** Durable rate-limit counters are `<ns>:rl:<key>` (`apps/api/src/common/durable-rate-limit.ts`). */
export function rateLimitKey(ns: string, key: string): string {
  return `${ns}:rl:${key}`;
}

/** SCAN pattern for one auth limiter's identities (`auth:<kind>:<identity>`). */
export function authLimiterPattern(ns: string, kind: AuthLimiterKind): string {
  return rateLimitKey(ns, `auth:${kind}:*`);
}

/** Pending TV pairings (`apps/api/src/auth/tv-pairing-store.ts`, 10-minute TTL). */
export function tvPairingPattern(ns: string): string {
  return `${ns}:tv-pair:*`;
}

/** Cached masjid cells (`apps/api/src/masjids/masjids-cache.ts`). Count only — geohashes are locations. */
export function masjidCellPattern(ns: string): string {
  return `${ns}:masjids:cell:v1:*`;
}

/**
 * Geoapify free plan: credits per UTC day. Mirrors `GEOAPIFY_DEFAULT_DAILY_CREDITS`
 * and `geoapifyDailyCaps` in `apps/api/src/masjids/masjids-rate-limit.ts`.
 */
export const GEOAPIFY_DEFAULT_DAILY_CREDITS = 3_000;
const GEOAPIFY_CREDITS_PER_CELL = 10;

export function geoapifyDailyCaps(credits: number): { cells: number; details: number } {
  return {
    cells: Math.floor((credits * 0.7) / GEOAPIFY_CREDITS_PER_CELL),
    details: Math.floor(credits * 0.25),
  };
}

/** Overpass (upstream) global budgets — `UPSTREAM_*` / `DETAIL_*` / `UNVERIFIED_*` in the same file. */
const UPSTREAM_PER_DAY = 5_000;
const UPSTREAM_PER_MINUTE = 20;
const DETAIL_UPSTREAM_PER_DAY = 1_500;
const UNVERIFIED_DETAIL_PER_DAY = 300;

export type QuotaCounter = { id: string; label: string; key: string; limit: number };

/**
 * Global masjid-finder counters for `day` (UTC `YYYY-MM-DD`): Geoapify credit
 * caps (keyed by calendar day) and the Overpass budgets (rolling windows
 * started by the first call). Per-client counters are never read.
 */
export function masjidQuotaCounters(
  ns: string,
  day: string,
  geoapifyCredits: number,
): QuotaCounter[] {
  const caps = geoapifyDailyCaps(geoapifyCredits);
  return [
    {
      id: "geoapify-cells",
      label: "Geoapify area lookups (today, UTC)",
      key: rateLimitKey(ns, `masjids:geoapify:cells:${day}`),
      limit: caps.cells,
    },
    {
      id: "geoapify-details",
      label: "Geoapify masjid details (today, UTC)",
      key: rateLimitKey(ns, `masjids:geoapify:details:${day}`),
      limit: caps.details,
    },
    {
      id: "overpass-day",
      label: "Overpass calls (24 h window)",
      key: rateLimitKey(ns, "masjids:upstream:day"),
      limit: UPSTREAM_PER_DAY,
    },
    {
      id: "overpass-minute",
      label: "Overpass calls (this minute)",
      key: rateLimitKey(ns, "masjids:upstream:minute"),
      limit: UPSTREAM_PER_MINUTE,
    },
    {
      id: "overpass-detail-day",
      label: "Overpass detail calls (24 h window)",
      key: rateLimitKey(ns, "masjids:upstream:detail:day"),
      limit: DETAIL_UPSTREAM_PER_DAY,
    },
    {
      id: "overpass-unverified-day",
      label: "Cold deep-link lookups (24 h window)",
      key: rateLimitKey(ns, "masjids:upstream:unverified:day"),
      limit: UNVERIFIED_DETAIL_PER_DAY,
    },
  ];
}

/** A Redis INCR counter value (string / number / null) → a non-negative integer, 0 when unset. */
export function parseCounter(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export type QuotaState = "ok" | "high" | "spent";

/** ≥ 80% of the cap is "high"; at or over the cap is "spent" (the API stops calling). */
export function quotaState(used: number, limit: number): QuotaState {
  if (limit <= 0 || used >= limit) return "spent";
  return used / limit >= 0.8 ? "high" : "ok";
}

/** Optional `GEOAPIFY_DAILY_CREDITS` → a positive integer, else the free-plan default (same rule as the API). */
export function parseGeoapifyCredits(raw: string | number | undefined): number {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : GEOAPIFY_DEFAULT_DAILY_CREDITS;
}

/** Limits for scanning Redis from a page render (never block the page on a huge keyspace). */
export const SCAN_BATCH = 500;
export const SCAN_MAX_KEYS = 20_000;
export const SCAN_TIME_BUDGET_MS = 1_500;

export type ScanCount = { count: number; truncated: boolean };

/**
 * CDN sources the app reads Qur'an / hadith from — jsDelivr first, GitHub raw
 * as the mirror (`apps/app/src/api/quran-remote.ts`, `hadith-remote.ts`,
 * `apps/app/src/lib/static-json-fetch.ts`). One small, real file each.
 */
export const CDN_PROBE_TARGETS = [
  {
    id: "quran-jsdelivr",
    label: "Qur'an editions · jsDelivr",
    url: "https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/eng-abdullahyusufal/1.json",
  },
  {
    id: "quran-github",
    label: "Qur'an editions · GitHub raw (mirror)",
    url: "https://raw.githubusercontent.com/fawazahmed0/quran-api/1/editions/eng-abdullahyusufal/1.json",
  },
  {
    id: "hadith-jsdelivr",
    label: "Hadith collections · jsDelivr",
    url: "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-abudawud.min.json",
  },
  {
    id: "hadith-github",
    label: "Hadith collections · GitHub raw (mirror)",
    url: "https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-abudawud.min.json",
  },
] as const;

export type CdnProbeResult = {
  id: string;
  label: string;
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number | null;
  /** Fixed, admin-facing reason (never a raw error string). */
  problem: string | null;
};

/** Shape one probe outcome. jsDelivr's 403 means "package too large / not warmed" — the app falls back to GitHub raw. */
export function shapeCdnProbe(
  target: { id: string; label: string },
  outcome:
    | { status: number; latencyMs: number }
    | { error: "timeout" | "network"; latencyMs: number },
): CdnProbeResult {
  if ("error" in outcome) {
    return {
      ...target,
      ok: false,
      httpStatus: null,
      latencyMs: outcome.latencyMs,
      problem: outcome.error === "timeout" ? "Timed out" : "Unreachable (DNS / network)",
    };
  }
  const ok = outcome.status >= 200 && outcome.status < 400;
  let problem: string | null = null;
  if (!ok) {
    problem =
      outcome.status === 403
        ? "403 — jsDelivr refusing the package (the app falls back to the mirror)"
        : outcome.status === 404
          ? "404 — file not found at this ref"
          : outcome.status === 429
            ? "429 — rate limited"
            : `HTTP ${outcome.status}`;
  }
  return { ...target, ok, httpStatus: outcome.status, latencyMs: outcome.latencyMs, problem };
}
