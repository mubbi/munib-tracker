/**
 * Supported platforms for the `app_versions` table (Versions module): phone, web and the
 * three TV builds, each gated on its own row. Canonical list in `@munib-tracker/shared`.
 */
import {
  APP_VERSION_PLATFORMS,
  type AppVersionPlatform,
} from "@munib-tracker/shared/app-version-platforms";

export {
  APP_VERSION_PLATFORM_LABELS,
  APP_VERSION_PLATFORMS,
  type AppVersionPlatform,
  isAppVersionPlatform,
  isTvAppVersionPlatform,
} from "@munib-tracker/shared/app-version-platforms";

/** Matches the API's version gate (`appVersionService.APP_VERSION_SEMVER_RE`). */
export const APP_VERSION_SEMVER_RE = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;

export function isValidAppVersion(value: string): boolean {
  return APP_VERSION_SEMVER_RE.test(value.trim());
}

/**
 * Numeric x.y.z comparison — same semantics as the API's `compareVersions`
 * (`apps/api/src/version/lib/semver.ts`): negative if a < b, 0 if equal, positive if a > b.
 */
export function compareAppVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .split(".")
      .map((p) => Number.parseInt(p, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * A version gate is coherent only when `minHard ≤ minSoft ≤ latest`. A hard
 * minimum above the latest released build would force every client onto an
 * update screen no store build can satisfy.
 */
export function isAppVersionOrderValid(
  latestVersion: string,
  minSoftVersion: string,
  minHardVersion: string,
): boolean {
  return (
    compareAppVersions(minHardVersion, minSoftVersion) <= 0 &&
    compareAppVersions(minSoftVersion, latestVersion) <= 0
  );
}

/** Store row shape the Versions table needs (Drizzle `AppVersion` satisfies it). */
type AppVersionRowLike = { platform: string };

/**
 * Every supported platform in display order (phones, web, TVs), each paired with its
 * row or `null` when it has none — so the table always shows every one and flags the
 * unconfigured ones instead of hiding them.
 */
export function listAppVersionSlots<T extends AppVersionRowLike>(
  rows: readonly T[],
): { platform: AppVersionPlatform; row: T | null }[] {
  const byPlatform = new Map(rows.map((row) => [row.platform, row]));
  return APP_VERSION_PLATFORMS.map((platform) => ({
    platform,
    row: byPlatform.get(platform) ?? null,
  }));
}

/**
 * What a gate does, matching the API (`resolveUpdateRequired`) and the app:
 *   below `minHard`               → blocked until updated
 *   `minHard` ≤ v < `minSoft`     → dismissible prompt that returns every launch
 *   `minSoft` ≤ v < `latest`      → dismissible prompt, dismissal remembered
 * A band is `null` when it is empty (e.g. soft min equal to hard min).
 */
export function describeAppVersionGate(row: {
  latestVersion: string;
  minSoftVersion: string;
  minHardVersion: string;
}): { blocksBelow: string; repromptsBelow: string | null; promptsOnceBelow: string | null } {
  return {
    blocksBelow: row.minHardVersion,
    repromptsBelow:
      compareAppVersions(row.minSoftVersion, row.minHardVersion) > 0 ? row.minSoftVersion : null,
    promptsOnceBelow:
      compareAppVersions(row.latestVersion, row.minSoftVersion) > 0 ? row.latestVersion : null,
  };
}
