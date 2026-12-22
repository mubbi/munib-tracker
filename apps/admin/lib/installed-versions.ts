import {
  APP_VERSION_PLATFORMS,
  type AppVersionPlatform,
  compareAppVersions,
  isAppVersionPlatform,
  isValidAppVersion,
} from "./app-versions";

/**
 * Installed app versions of active devices (DECISIONS D82). The API stamps
 * `auth_sessions.appVersion` / `appPlatform` / `lastSeenAt` on session issue and
 * refresh; the query groups active sessions by (platform, version) and these
 * pure helpers do the semver maths in JS (never in SQL). Client-safe.
 */

/** A session counts as an active device when seen within this many days. */
export const ACTIVE_DEVICE_DAYS = 30;
/** Versions listed per platform before the rest are folded into "Other". */
export const VERSION_BREAKDOWN_LIMIT = 6;

export type VersionCount = { version: string; devices: number };
export type InstalledVersionRow = { platform: string; version: string; devices: number };

export type GateLike = { latestVersion: string; minSoftVersion: string; minHardVersion: string };

export type PlatformInstalls = {
  platform: AppVersionPlatform;
  total: number;
  /** Newest first; malformed versions sort last. */
  versions: VersionCount[];
  /** Below each threshold of the current gate (null when the platform has no row). */
  belowHard: number | null;
  belowSoft: number | null;
  belowLatest: number | null;
};

function byVersionDesc(a: VersionCount, b: VersionCount): number {
  const va = isValidAppVersion(a.version);
  const vb = isValidAppVersion(b.version);
  if (va !== vb) return va ? -1 : 1;
  return va ? compareAppVersions(b.version, a.version) : a.version.localeCompare(b.version);
}

/**
 * Devices on a version strictly below `threshold`. Malformed versions are not
 * counted — the API treats them as "no prompt" too.
 */
export function devicesBelow(versions: readonly VersionCount[], threshold: string): number {
  if (!isValidAppVersion(threshold)) return 0;
  return versions.reduce(
    (sum, v) =>
      isValidAppVersion(v.version) && compareAppVersions(v.version, threshold) < 0
        ? sum + v.devices
        : sum,
    0,
  );
}

/** One entry per supported platform (display order), with its gate impact. */
export function summarizeInstalledVersions(
  rows: readonly InstalledVersionRow[],
  gates: ReadonlyArray<{ platform: AppVersionPlatform; row: GateLike | null }>,
): PlatformInstalls[] {
  const byPlatform = new Map<AppVersionPlatform, Map<string, number>>();
  for (const row of rows) {
    if (!isAppVersionPlatform(row.platform) || row.devices <= 0) continue;
    const version = row.version.trim();
    const counts = byPlatform.get(row.platform) ?? new Map<string, number>();
    counts.set(version, (counts.get(version) ?? 0) + row.devices);
    byPlatform.set(row.platform, counts);
  }
  return APP_VERSION_PLATFORMS.map((platform) => {
    const versions = [...(byPlatform.get(platform) ?? new Map()).entries()]
      .map(([version, devices]) => ({ version, devices }))
      .sort(byVersionDesc);
    const gate = gates.find((g) => g.platform === platform)?.row ?? null;
    return {
      platform,
      total: versions.reduce((sum, v) => sum + v.devices, 0),
      versions,
      belowHard: gate ? devicesBelow(versions, gate.minHardVersion) : null,
      belowSoft: gate ? devicesBelow(versions, gate.minSoftVersion) : null,
      belowLatest: gate ? devicesBelow(versions, gate.latestVersion) : null,
    };
  });
}

/** Top versions plus an "Other" bucket, for compact display. */
export function topVersions(
  versions: readonly VersionCount[],
  limit = VERSION_BREAKDOWN_LIMIT,
): VersionCount[] {
  if (versions.length <= limit) return [...versions];
  const head = versions.slice(0, limit);
  const rest = versions.slice(limit).reduce((sum, v) => sum + v.devices, 0);
  return [...head, { version: "Other", devices: rest }];
}
