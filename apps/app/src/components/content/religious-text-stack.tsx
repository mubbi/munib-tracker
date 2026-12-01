import type { ReadingSurface } from "@munib-tracker/shared/types";
import { StyleSheet, View } from "react-native";

import { EnglishMeaningLabel } from "@/components/content/english-meaning-label";
import { RecitedAyahWords } from "@/components/quran/recited-words";
import { useReadingTypography } from "@/components/reading-typography-context";
import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { useRecitedAyahInRange } from "@/hooks/use-recitation-follow";
import { useScriptureMeaning } from "@/hooks/use-scripture-meaning";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { arabicReadingLayout } from "@/lib/reading-typography";
import type { QuranMeaningRef } from "@/lib/scripture-meaning";

/**
 * Arabic + transliteration + translation stack with user font preferences applied.
 * Used on Learn Salah and Journey to Jannah inner pages.
 *
 * `translation` is the English meaning from Learn content — D45: it is never translated by hand
 * or AI. Pass `quranRef` for an ayah so a non-English UI shows the user's dataset translation;
 * otherwise a non-English UI keeps the English and shows an "English meaning" label.
 */
export function ReligiousTextStack({
  arabic,
  transliteration,
  translation,
  surface,
  compact,
  quranRef,
}: {
  arabic?: string;
  transliteration?: string;
  translation?: string;
  surface?: ReadingSurface;
  /** Suppress top margin when nested inside another padded block. */
  compact?: boolean;
  /** Ayah span the translation belongs to (dataset translation in non-English UIs). */
  quranRef?: QuranMeaningRef | null;
}) {
  const { sizes } = useReadingTypography(surface);
  const { tokens } = useThemeTokens();
  const meaning = useScriptureMeaning(translation, quranRef);
  // Recitation follow-along: an ayah of `quranRef` is in the shared player.
  const recitedAyah = useRecitedAyahInRange(quranRef?.surah, quranRef?.ayahFrom, quranRef?.ayahTo);
  const singleAyah =
    quranRef != null && (quranRef.ayahTo ?? quranRef.ayahFrom) === quranRef.ayahFrom;

  if (!arabic && !transliteration && !translation) return null;

  return (
    <View style={[styles.stack, compact ? styles.stackCompact : null]}>
      {arabic ? (
        <ThemedText
          type="arabic"
          accessibilityLanguage="ar"
          testID={recitedAyah != null ? "religious-text-reciting" : undefined}
          style={[
            arabicReadingLayout(sizes.arabic),
            recitedAyah != null
              ? [styles.reciting, { backgroundColor: tokens.recitation.ayah }]
              : null,
          ]}
        >
          {/* One ayah: follow word by word. A joined span: the block band alone. */}
          {singleAyah && quranRef ? (
            <RecitedAyahWords surah={quranRef.surah} ayah={quranRef.ayahFrom} text={arabic} />
          ) : (
            arabic
          )}
        </ThemedText>
      ) : null}
      {transliteration ? (
        <ThemedText
          type="caption"
          themeColor="mutedForeground"
          style={[
            styles.translit,
            { fontSize: sizes.transliteration, lineHeight: sizes.transliteration * 1.35 },
          ]}
        >
          {transliteration}
        </ThemedText>
      ) : null}
      {translation ? (
        <ThemedText
          type="small"
          style={{ fontSize: sizes.translation, lineHeight: sizes.translation * 1.45 }}
        >
          {meaning.text}
        </ThemedText>
      ) : null}
      {translation ? <EnglishMeaningLabel visible={meaning.englishFallback} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.oneHalf, marginTop: Spacing.two },
  stackCompact: { marginTop: 0 },
  translit: { fontStyle: "italic" },
  reciting: { borderRadius: Radius.sm },
});
