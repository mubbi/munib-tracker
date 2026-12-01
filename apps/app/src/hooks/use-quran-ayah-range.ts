import { useQuery } from "@tanstack/react-query";

import {
  loadQuranAyahCardsRanges,
  loadQuranAyahRange,
  type QuranAyahCardsPayload,
  type QuranAyahRangeTexts,
} from "@/lib/quran-ayah-range";

type QuranRange = { surah: number; ayahFrom: number; ayahTo: number };

/**
 * Cache-first Arabic + transliteration for a Learn evidence ayah range.
 * Uses a dynamic import of `@/lib/quran` so ayah JSON stays out of `__common`.
 */
export function useQuranAyahRange(
  surah: number,
  ayahFrom: number,
  ayahTo?: number,
): QuranAyahRangeTexts | undefined {
  const end = ayahTo ?? ayahFrom;
  const { data } = useQuery({
    queryKey: ["quran-ayah-range", surah, ayahFrom, end],
    enabled: surah >= 1 && surah <= 114 && ayahFrom >= 1,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    networkMode: "offlineFirst",
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
    queryFn: () => loadQuranAyahRange(surah, ayahFrom, ayahTo),
  });
  return data;
}

/**
 * Cache-first per-ayah cards (Arabic, transliteration, translation in the
 * reader's edition) for one or more zikr spans — shared by the zikr detail's
 * ayah cards / mushaf and the guided session's mushaf, so both read one cache
 * entry. Like {@link useQuranAyahRange}, `@/lib/quran` is imported on demand.
 */
export function useQuranAyahCardsRanges(ranges: readonly QuranRange[], editionId: string) {
  const rangesKey = ranges.map((r) => `${r.surah}:${r.ayahFrom}-${r.ayahTo}`).join("|");
  return useQuery({
    queryKey: ["quran-ayah-cards-ranges", rangesKey, editionId],
    enabled: ranges.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    networkMode: "offlineFirst",
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
    queryFn: (): Promise<QuranAyahCardsPayload[]> =>
      loadQuranAyahCardsRanges([...ranges], editionId),
  });
}
