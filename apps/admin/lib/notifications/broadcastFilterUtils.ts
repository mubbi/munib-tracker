import {
  ADMIN_BROADCAST_PLATFORMS,
  type AdminBroadcastFilters,
  type AdminBroadcastPlatform,
} from "@munib-tracker/shared/admin-broadcasts";

const PLATFORM_LABELS: Record<AdminBroadcastPlatform, string> = {
  ios: "iOS",
  android: "Android",
  web: "Web",
};

/**
 * Normalized `push_tokens` matchers for a broadcast's platform / language
 * filters. The same values pick the audience (a user with a matching token)
 * AND the devices pushed to — an "iOS only" broadcast must not reach the same
 * user's Android phone, nor an "ar" broadcast their `en` devices.
 * Empty arrays mean "no constraint".
 */
export function pushTokenFilterValues(filters: AdminBroadcastFilters): {
  platforms: AdminBroadcastPlatform[];
  locales: string[];
} {
  const platforms = [
    ...new Set(
      (filters.platforms ?? []).filter((p): p is AdminBroadcastPlatform =>
        (ADMIN_BROADCAST_PLATFORMS as readonly string[]).includes(p),
      ),
    ),
  ];
  const locales = [...new Set((filters.locales ?? []).map((l) => l.trim()).filter(Boolean))];
  return { platforms, locales };
}

export function countActiveBroadcastFilters(filters: AdminBroadcastFilters): number {
  let count = 0;
  if (filters.platforms?.length) count += 1;
  if (filters.locales?.length) count += 1;
  if (filters.activeWithinDays != null) count += 1;
  if (filters.inactiveForDays != null) count += 1;
  return count;
}

export function formatBroadcastFilterSummary(filters: AdminBroadcastFilters): string[] {
  const lines: string[] = [];
  if (filters.platforms?.length) {
    lines.push(`Platforms: ${filters.platforms.map((p) => PLATFORM_LABELS[p] ?? p).join(", ")}`);
  }
  if (filters.locales?.length) lines.push(`Languages: ${filters.locales.join(", ")}`);
  if (filters.activeWithinDays != null)
    lines.push(`Active within ${filters.activeWithinDays} days`);
  if (filters.inactiveForDays != null) lines.push(`Inactive for ${filters.inactiveForDays}+ days`);
  return lines;
}
