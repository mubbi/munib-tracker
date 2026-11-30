import { useCallback, useState } from "react";

/**
 * TV mapped ayah cards per page — the same cap as the hadith TV list, which hit
 * out-of-memory on ~1 GB Leanback AVDs when every card mounted at once.
 */
export const TV_AYAH_PAGE_SIZE = 40;
/** Cards kept mounted past an anchor ayah, so D-pad Down has somewhere to go. */
const ANCHOR_LEAD = 10;

/**
 * How many leading ayah cards to mount: at least `count`, always reaching
 * `ANCHOR_LEAD` cards past every anchor (deep-linked / resumed ayah, playing
 * ayah), never more than the surah has.
 */
export function tvAyahWindowSize(
  count: number,
  ayahCount: number,
  anchors: readonly (number | null | undefined)[],
): number {
  let size = count;
  for (const anchor of anchors) {
    if (anchor != null && anchor > 0) size = Math.max(size, anchor + ANCHOR_LEAD);
  }
  return Math.min(ayahCount, size);
}

/**
 * The TV surah reader's mounted window (MOB-Q-17). Starts at one page seeded
 * to cover the anchors, grows (never shrinks) as audio follow-along advances,
 * and by a page per "Show more". A new surah starts over. Off TV the whole
 * surah is mounted — the FlatList virtualizes there.
 */
export function useTvAyahWindow({
  enabled,
  surahNumber,
  ayahCount,
  anchors,
}: {
  enabled: boolean;
  surahNumber: number;
  ayahCount: number;
  anchors: readonly (number | null | undefined)[];
}): { visible: number; hasMore: boolean; showMore: () => void } {
  const [mounted, setMounted] = useState({ surah: surahNumber, count: TV_AYAH_PAGE_SIZE });
  const base = mounted.surah === surahNumber ? mounted.count : TV_AYAH_PAGE_SIZE;
  const visible = enabled ? tvAyahWindowSize(base, ayahCount, anchors) : ayahCount;
  // Keep what an anchor mounted: when playback stops, the focused card stays.
  if (enabled && visible > base) setMounted({ surah: surahNumber, count: visible });

  const showMore = useCallback(
    () => setMounted({ surah: surahNumber, count: visible + TV_AYAH_PAGE_SIZE }),
    [surahNumber, visible],
  );
  return { visible, hasMore: visible < ayahCount, showMore };
}
