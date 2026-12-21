import "server-only";
import { authSessionsTable } from "@munib-tracker/db/schema";
import { and, count, gt, gte, isNotNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { ACTIVE_DEVICE_DAYS, type InstalledVersionRow } from "../installed-versions";

/**
 * Active devices per (platform, version) from `auth_sessions` (D82): a session
 * whose refresh token is still valid and that was seen in the last
 * ACTIVE_DEVICE_DAYS. Sessions from before the API stamped versions have no
 * version until their next refresh — `unreported` counts those. Cached per
 * instance for 5 minutes.
 */

const TTL_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

export type InstalledVersionsOverview = {
  rows: InstalledVersionRow[];
  /** Live sessions that haven't reported a version yet. */
  unreported: number;
  generatedAt: Date;
};

async function load(now: Date): Promise<InstalledVersionsOverview> {
  const s = authSessionsTable;
  const since = new Date(now.getTime() - ACTIVE_DEVICE_DAYS * DAY_MS);
  const [rows, [coverage]] = await Promise.all([
    getDb()
      .select({ platform: s.appPlatform, version: s.appVersion, devices: count() })
      .from(s)
      .where(
        and(
          isNotNull(s.appVersion),
          isNotNull(s.appPlatform),
          gt(s.refreshExpiresAt, now),
          gte(s.lastSeenAt, since),
        ),
      )
      .groupBy(s.appPlatform, s.appVersion),
    getDb()
      .select({ unreported: sql<number>`count(*) filter (where ${s.appVersion} is null)` })
      .from(s)
      .where(gt(s.refreshExpiresAt, now)),
  ]);
  return {
    rows: rows.map((r) => ({
      platform: r.platform ?? "",
      version: r.version ?? "",
      devices: Number(r.devices),
    })),
    unreported: Number(coverage?.unreported ?? 0),
    generatedAt: now,
  };
}

let cached: InstalledVersionsOverview | null = null;

/** Null when the query fails (e.g. the API migration hasn't run yet) — the page still renders. */
export async function getInstalledVersions(
  now = new Date(),
): Promise<InstalledVersionsOverview | null> {
  if (cached && now.getTime() - cached.generatedAt.getTime() < TTL_MS) return cached;
  try {
    cached = await load(now);
    return cached;
  } catch {
    return null;
  }
}
