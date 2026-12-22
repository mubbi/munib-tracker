import "server-only";
import { getAdminEnv } from "../env";
import {
  AUTH_LIMITERS,
  type AuthLimiterKind,
  authLimiterPattern,
  masjidCellPattern,
  masjidQuotaCounters,
  parseCounter,
  parseGeoapifyCredits,
  type QuotaState,
  quotaState,
  SCAN_BATCH,
  SCAN_MAX_KEYS,
  SCAN_TIME_BUDGET_MS,
  type ScanCount,
  tvPairingPattern,
} from "../platform-ops";
import { getRedisClient, redisNamespace } from "./redisCronLock";

/**
 * Read-only Redis stats for `/platform` (masjid-finder quotas, auth throttles,
 * pending TV pairings), from the same Redis + namespace as the API. Counts
 * only: limiter keys hold raw client IPs and masjid cell keys are geohashes,
 * so key names never leave this module. Without `REDIS_URL` (or when Redis is
 * unreachable) every reader returns `{ available: false }`.
 */

type Redis = NonNullable<Awaited<ReturnType<typeof getRedisClient>>>;

/** Count keys matching `pattern`, optionally collecting them, inside the shared scan budget. */
async function scanKeys(
  redis: Redis,
  pattern: string,
  deadline: number,
  collect: boolean,
): Promise<ScanCount & { keys: string[] }> {
  let count = 0;
  const keys: string[] = [];
  for await (const batch of redis.scanIterator({ MATCH: pattern, COUNT: SCAN_BATCH })) {
    const found = Array.isArray(batch) ? batch : [batch];
    count += found.length;
    if (collect) keys.push(...found.map(String));
    if (count >= SCAN_MAX_KEYS || Date.now() > deadline) {
      return { count, truncated: true, keys };
    }
  }
  return { count, truncated: false, keys };
}

export type MasjidQuotaStats =
  | { available: false }
  | {
      available: true;
      geoapifyCredits: number;
      counters: { id: string; label: string; used: number; limit: number; state: QuotaState }[];
      cachedCells: ScanCount;
    };

export async function getMasjidQuotaStats(now = new Date()): Promise<MasjidQuotaStats> {
  const redis = await getRedisClient();
  if (!redis?.isOpen) return { available: false };
  try {
    const credits = parseGeoapifyCredits(getAdminEnv().GEOAPIFY_DAILY_CREDITS);
    const counters = masjidQuotaCounters(redisNamespace(), now.toISOString().slice(0, 10), credits);
    const values = await redis.mGet(counters.map((c) => c.key));
    const cells = await scanKeys(
      redis,
      masjidCellPattern(redisNamespace()),
      Date.now() + SCAN_TIME_BUDGET_MS,
      false,
    );
    return {
      available: true,
      geoapifyCredits: credits,
      counters: counters.map((c, i) => {
        const used = parseCounter(values[i]);
        return { id: c.id, label: c.label, used, limit: c.limit, state: quotaState(used, c.limit) };
      }),
      cachedCells: { count: cells.count, truncated: cells.truncated },
    };
  } catch {
    return { available: false };
  }
}

export type AuthThrottleRow = {
  kind: AuthLimiterKind;
  label: string;
  limit: number;
  window: string;
  /** Identities with a live window (any count). */
  tracked: number;
  /** Identities at or over the limit right now — their next call gets a 429. */
  atLimit: number;
  truncated: boolean;
};

export type AuthThrottleStats =
  { available: false } | { available: true; limiters: AuthThrottleRow[]; tvPairings: ScanCount };

export async function getAuthThrottleStats(): Promise<AuthThrottleStats> {
  const redis = await getRedisClient();
  if (!redis?.isOpen) return { available: false };
  try {
    const ns = redisNamespace();
    const deadline = Date.now() + SCAN_TIME_BUDGET_MS;
    const limiters: AuthThrottleRow[] = [];
    for (const kind of Object.keys(AUTH_LIMITERS) as AuthLimiterKind[]) {
      const { limit, window, label } = AUTH_LIMITERS[kind];
      const scan = await scanKeys(redis, authLimiterPattern(ns, kind), deadline, true);
      let atLimit = 0;
      for (let i = 0; i < scan.keys.length; i += SCAN_BATCH) {
        const values = await redis.mGet(scan.keys.slice(i, i + SCAN_BATCH));
        atLimit += values.filter((v) => parseCounter(v) >= limit).length;
      }
      limiters.push({
        kind,
        label,
        limit,
        window,
        tracked: scan.count,
        atLimit,
        truncated: scan.truncated,
      });
    }
    const tv = await scanKeys(redis, tvPairingPattern(ns), Date.now() + SCAN_TIME_BUDGET_MS, false);
    return {
      available: true,
      limiters,
      tvPairings: { count: tv.count, truncated: tv.truncated },
    };
  } catch {
    return { available: false };
  }
}
