import { isRtlLocale } from "@munib-tracker/shared/i18n";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { PageLayoutRenderer } from "@/components/quran/page-layout-renderer";
import { Chip } from "@/components/ui/chip";
import { Spacing } from "@/constants/theme";
import { ayahFromCard, type QuranAyahCardsPayload } from "@/lib/quran-ayah-range";
import { usePreferences } from "@/stores/preferences-store";

type QuranRangeMushafProps = {
  /** Loaded spans (one per surah) — e.g. 2:255, 2:285–286, the three Quls, Al-Mulk. */
  sections: QuranAyahCardsPayload[];
  arabicSize: number;
  transliterationSize?: number;
  translationSize?: number;
  /** `surah:ayah` being recited right now — highlighted so the reader can follow along. */
  activeAyahId?: string | null;
  /** A tap on an ayah: play the recitation from it (or pause it when it is the one playing). */
  onAyahPress?: (surah: number, ayah: number) => void;
};

/** `"2:255"` → `{ surah: 2, ayah: 255 }`; anything else → `undefined`. */
function parseAyahId(id: string | null | undefined): { surah: number; ayah: number } | undefined {
  if (!id) return undefined;
  const [surah, ayah] = id.split(":").map(Number);
  return surah != null && ayah != null && Number.isInteger(surah) && Number.isInteger(ayah)
    ? { surah, ayah }
    : undefined;
}

/**
 * A zikr's Qur'an span set as a mushaf passage — the page reader's own layout
 * (gilt leaf, surah banner + basmala where a surah opens, justified Arabic with
 * a numbered end-of-ayah rosette after every verse), so a long recitation like
 * Al-Mulk reads verse by verse instead of as one undivided paragraph. The
 * Arabic always flows on as one printed page — the reader's global
 * transliteration / translation defaults would break it into tall per-ayah
 * blocks — and the chips above it reveal either on demand (each ayah then
 * gets its meaning beneath). The playing ayah is highlighted.
 */
export function QuranRangeMushaf({
  sections,
  arabicSize,
  transliterationSize,
  translationSize,
  activeAyahId,
  onAyahPress,
}: QuranRangeMushafProps) {
  const { t } = useTranslation();
  const { translationLocale } = usePreferences();
  const [showTransliteration, setShowTransliteration] = useState(false);
  const [showTranslation, setShowTranslation] = useState(false);

  // Composite `surah:ayah` keys: the three Quls each have an ayah 1.
  const { ayahs, translation, transliteration } = useMemo(() => {
    const translationMap: Record<string, string> = {};
    const translitMap: Record<string, string> = {};
    const all = sections.flatMap((section) =>
      section.ayahs.map((card) => {
        const key = `${section.surah}:${card.ayah}`;
        if (card.translation) translationMap[key] = card.translation;
        if (card.transliteration) translitMap[key] = card.transliteration;
        return ayahFromCard(section.surah, card);
      }),
    );
    return { ayahs: all, translation: translationMap, transliteration: translitMap };
  }, [sections]);

  const translationDir = isRtlLocale(translationLocale) ? "rtl" : "ltr";

  const hasTransliteration = Object.keys(transliteration).length > 0;
  const hasTranslation = Object.keys(translation).length > 0;

  return (
    <View style={styles.root}>
      {hasTransliteration || hasTranslation ? (
        <View style={styles.toggles}>
          {hasTransliteration ? (
            <Chip
              role="switch"
              label={t("quran.transliteration")}
              icon={{ ios: "textformat.abc", android: "abc", web: "abc" }}
              selected={showTransliteration}
              onPress={() => setShowTransliteration((on) => !on)}
            />
          ) : null}
          {hasTranslation ? (
            <Chip
              role="switch"
              label={t("quran.translation")}
              icon={{ ios: "text.alignleft", android: "notes", web: "notes" }}
              selected={showTranslation}
              onPress={() => setShowTranslation((on) => !on)}
            />
          ) : null}
        </View>
      ) : null}
      <PageLayoutRenderer
        ayahs={ayahs}
        arabicSize={arabicSize}
        transliterationSize={transliterationSize}
        translationSize={translationSize}
        transliteration={transliteration}
        translation={translation}
        showTransliteration={showTransliteration}
        showTranslation={showTranslation}
        translationDir={translationDir}
        secondTranslationDir="ltr"
        highlightAyah={parseAyahId(activeAyahId)}
        onAyahPress={onAyahPress}
        ayahPressHint={onAyahPress ? t("quran.reader.playsFromAyah") : undefined}
        compactFrame
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.two },
  toggles: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: Spacing.two,
  },
});
