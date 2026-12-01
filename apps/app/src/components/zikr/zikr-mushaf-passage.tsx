import type { ReactNode } from "react";

import { QuranRangeMushaf } from "@/components/quran/quran-range-mushaf";
import { useQuranAyahCardsRanges } from "@/hooks/use-quran-ayah-range";
import { resolveQuranEditionId } from "@/lib/translation-locale";
import type { ZikrQuranRange } from "@/lib/zikr-quran";
import { usePreferences } from "@/stores/preferences-store";

const BUNDLED_EN_FALLBACK = "en-pickthall";

type ZikrMushafPassageProps = {
  ranges: ZikrQuranRange[];
  arabicSize: number;
  transliterationSize?: number;
  translationSize?: number;
  activeAyahId?: string | null;
  onAyahPress?: (surah: number, ayah: number) => void;
  /** The zikr's own text, shown until the ayahs load (or if they can't). */
  fallback: ReactNode;
};

/**
 * A Qur'anic zikr in a guided session (Ayat al-Kursi, the Quls, Al-Mulk …) as a
 * mushaf passage. Loaded lazily by the reading card so the Qur'an text loader
 * stays out of the Adhkar screens' first-load graph (docs/PROFILING.md).
 */
export function ZikrMushafPassage({ ranges, fallback, ...mushaf }: ZikrMushafPassageProps) {
  const { translationLocale, locale } = usePreferences();
  const editionId = resolveQuranEditionId({ translationLocale, locale }) || BUNDLED_EN_FALLBACK;
  const { data } = useQuranAyahCardsRanges(ranges, editionId);
  // The session must never go blank: until (or unless) the ayahs load, read the zikr's own text.
  if (!data?.length || data.every((section) => section.ayahs.length === 0)) return fallback;
  return <QuranRangeMushaf sections={data} {...mushaf} />;
}
