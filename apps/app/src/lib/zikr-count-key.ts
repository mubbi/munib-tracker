import type { AfterSalahPrayer, ZikrItem } from "@munib-tracker/shared/types";

/** In-memory key for today's zikr count map (optionally per prayer, fard or Witr). */
export function zikrCountKey(zikrId: string, prayerId?: AfterSalahPrayer): string {
  return prayerId ? `${zikrId}::${prayerId}` : zikrId;
}

export function getZikrCountFromMap(
  counts: Record<string, number>,
  zikrId: string,
  prayerId?: AfterSalahPrayer,
): number {
  return counts[zikrCountKey(zikrId, prayerId)] ?? 0;
}

type TargetFields = Pick<ZikrItem, "targetCount" | "prayerTargets">;

/**
 * The daily repetition target of a zikr — per salah when it differs (the Quls
 * are ×3 after Fajr and Maghrib, once otherwise). Every zikr is recited at least
 * once, so a missing / zero target means a single recitation (never an arbitrary
 * tasbeeh default like 33).
 */
export function zikrTarget(item: Partial<TargetFields>, prayer?: AfterSalahPrayer): number {
  const perPrayer = prayer ? item.prayerTargets?.[prayer] : undefined;
  const target = perPrayer ?? item.targetCount;
  return target && target > 0 ? Math.floor(target) : 1;
}

/**
 * The "why we recite this" line for this salah: the per-salah reason when there
 * is one (the Quls' ×3 after Fajr and Maghrib), else the general virtue.
 */
export function zikrVirtue(
  item: Pick<ZikrItem, "virtues" | "prayerVirtues">,
  prayer?: AfterSalahPrayer,
): string | undefined {
  const text = (prayer ? item.prayerVirtues?.[prayer] : undefined) ?? item.virtues;
  return text?.trim() || undefined;
}

/** Source hadith that apply after this salah (untagged ones apply after every salah). */
export function sourcesForPrayer<T extends { prayers?: AfterSalahPrayer[] }>(
  sources: readonly T[],
  prayer?: AfterSalahPrayer,
): T[] {
  if (!prayer) return [...sources];
  return sources.filter((s) => !s.prayers?.length || s.prayers.includes(prayer));
}

/**
 * Supported only by weak narrations (for this salah): shown, but never required
 * for a set to count as done.
 */
export function isZikrOptional(
  item: Pick<ZikrItem, "optional" | "optionalPrayers">,
  prayer?: AfterSalahPrayer,
): boolean {
  if (item.optional) return true;
  return prayer ? (item.optionalPrayers?.includes(prayer) ?? false) : false;
}

/** A zikr counts as done once its daily target is met (a single recitation when untargeted). */
export function isZikrItemDone(count: number, targetCount?: number): boolean {
  return count >= zikrTarget({ targetCount });
}
