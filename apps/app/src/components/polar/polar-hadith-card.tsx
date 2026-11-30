import type { HadithItem } from "@munib-tracker/shared/types";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { EnglishMeaningLabel } from "@/components/content/english-meaning-label";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { RetryCard } from "@/components/ui/retry-card";
import { SkeletonPlaceholder } from "@/components/ui/skeleton";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { Radius, Spacing } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import {
  arabicEstimatePassage,
  englishEstimatePassage,
  POLAR_HADITH_ID,
  POLAR_HADITH_PRINT_NUMBER,
} from "@/lib/polar-hadith";
import { ensureHadithItem, hadithCollectionId } from "@/lib/prayer-info";
import { arabicReadingLayout, translationReadingStyle } from "@/lib/reading-typography";

/**
 * The passage of the hadith of the Dajjal's long days that carries the
 * instruction to estimate the Salah times — cut out of the Sahih Muslim dataset
 * text (cache-first remote collection), never typed in. The English meaning is
 * the dataset's English edition, labelled as English in any other UI language
 * (D45); the full hadith, with the reader's own translation, is one tap away.
 */
export function PolarHadithCard() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const [hadith, setHadith] = useState<HadithItem | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<{ error: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load on retry.
  useEffect(() => {
    let cancelled = false;
    setHadith(undefined);
    setLoadError(null);
    ensureHadithItem(POLAR_HADITH_ID).then(
      (item) => {
        if (!cancelled) setHadith(item ?? null);
      },
      (error: unknown) => {
        if (!cancelled) setLoadError({ error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const reference = t("polar.guide.hadith.reference", { number: POLAR_HADITH_PRINT_NUMBER });
  const open = () =>
    router.push({
      pathname: "/hadith/[collection]",
      params: {
        collection: hadithCollectionId(POLAR_HADITH_ID),
        q: hadith?.reference ?? POLAR_HADITH_ID.split(":")[1] ?? "",
      },
    });

  if (loadError) {
    return <RetryCard error={loadError.error} onRetry={() => setAttempt((n) => n + 1)} />;
  }

  if (hadith === undefined) {
    return (
      <View style={[styles.card, { backgroundColor: colors.muted }]}>
        <SkeletonPlaceholder preset="rows" count={3} accessibilityLabel={t("hadith.loading")} />
      </View>
    );
  }

  const arabic = hadith ? arabicEstimatePassage(hadith.arabic) : null;
  const english = hadith ? englishEstimatePassage(hadith.english) : null;

  return (
    <View style={[styles.card, { backgroundColor: colors.muted }]} testID="polar-hadith-card">
      {arabic || english ? (
        <TvReadableBlock>
          <View style={styles.passage}>
            {arabic ? (
              <ThemedText
                type="arabic"
                accessibilityLanguage="ar"
                style={[styles.arabic, arabicReadingLayout(22)]}
                testID="polar-hadith-arabic"
              >
                {`… ${arabic} …`}
              </ThemedText>
            ) : null}
            {arabic && english ? (
              <View style={[styles.divider, { backgroundColor: tokens.hairline }]} />
            ) : null}
            {english ? (
              <>
                <ThemedText
                  type="small"
                  themeColor="foreground"
                  accessibilityLanguage="en"
                  style={translationReadingStyle("en", 15)}
                  testID="polar-hadith-meaning"
                >
                  {`… ${english}`}
                </ThemedText>
                <EnglishMeaningLabel visible={!i18n.language.startsWith("en")} />
              </>
            ) : null}
          </View>
        </TvReadableBlock>
      ) : (
        <ThemedText type="small" themeColor="mutedForeground">
          {t("polar.guide.hadith.unavailable")}
        </ThemedText>
      )}

      <ThemedText type="caption" style={{ color: tokens.accentOnSoft }}>
        {reference}
      </ThemedText>
      <Button
        label={t("polar.guide.hadith.open")}
        variant="secondary"
        size="sm"
        trailingIcon={{ ios: "arrow.up.right", android: "open_in_new", web: "open_in_new" }}
        onPress={open}
        style={{ borderColor: tokens.hairline }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
  },
  passage: { gap: Spacing.two },
  arabic: { lineHeight: 38 },
  divider: { height: StyleSheet.hairlineWidth, alignSelf: "stretch", marginVertical: Spacing.one },
});
