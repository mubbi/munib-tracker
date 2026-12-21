/** Supported platforms for the `app_versions` table (Versions module). */
export const APP_VERSION_PLATFORMS = ["ios", "android", "web"] as const;

export type AppVersionPlatform = (typeof APP_VERSION_PLATFORMS)[number];

export function isAppVersionPlatform(value: string): value is AppVersionPlatform {
  return (APP_VERSION_PLATFORMS as readonly string[]).includes(value);
}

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
