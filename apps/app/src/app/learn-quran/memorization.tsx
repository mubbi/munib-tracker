import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { JannahCallout, JannahDisclaimer } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import {
  LearnGrid,
  LearnSplitLayout,
  useLearnWideLayout,
} from "@/components/learn-guide/learn-wide-layout";
import { ReciteAlongButton } from "@/components/quran/recite-along-button";
import { QuranGuideClipPlayButton } from "@/components/quran-guide/ayah-play-button";
import { QuranGuideTopicAside } from "@/components/quran-guide/quran-guide-aside";
import { LearnReadingChrome } from "@/components/reading-typography-context";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { Radius, Spacing } from "@/constants/theme";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { goBackOrReplace } from "@/lib/navigation";
import {
  ensureQuranGuideContent,
  getQuranGuideMemorizationPlans,
  isQuranGuideContentReady,
} from "@/lib/quran-guide";
import { QURAN_GUIDE_MEMORIZATION_LISTEN } from "@/lib/quran-guide-audio";
import { wholeSurah } from "@/lib/recite-along/passages";
import { routeMetadata } from "@/lib/seo/route-metadata";

export default function LearnQuranMemorizationScreen() {
  const router = useRouter();
  const { maxContentWidth } = useLearnWideLayout();
  const { t } = useTranslation();
  const { tokens } = useThemeTokens();
  const { version: contentVersion, ready: contentReady } = useEnsureContent(
    ensureQuranGuideContent,
    isQuranGuideContentReady,
  );
  // Re-read per locale / overlay pack / once the corpus lands.
  const read = useContentRead(contentVersion);
  const plans = useMemo(() => read(getQuranGuideMemorizationPlans), [read]);

  return (
    <ScreenLayout
      readingProgress
      reportKind="learn_quran"
      eyebrow={t("learnQuran.eyebrow")}
      title={t("learnQuran.hifzTitle")}
      subtitle={t("learnQuran.hifzSubtitle")}
      onBack={() => goBackOrReplace(router, "/learn-quran" as Href)}
      maxContentWidth={maxContentWidth}
    >
      <Seo path="/learn-quran/memorization" />
      <LearnContentGate ready={contentReady}>
        <LearnSplitLayout aside={<QuranGuideTopicAside currentId="memorization" />}>
          <Stagger>
            <JannahCallout tone="info">{t("learnQuran.hifzIntro")}</JannahCallout>

            <LearnReadingChrome surface="learn_quran">
              <LearnGrid maxColumns={2} gap={Spacing.four} passthrough>
                {plans.map((plan) => {
                  const listen =
                    QURAN_GUIDE_MEMORIZATION_LISTEN[plan.id] ??
                    (plan.surahNumbers?.[0] ? { surah: plan.surahNumbers[0], ayah: 1 } : undefined);
                  const reciteSurah = plan.surahNumbers?.[0]
                    ? wholeSurah(plan.surahNumbers[0])
                    : null;
                  return (
                    <Card key={plan.id} style={styles.card}>
                      <View style={styles.planHeader}>
                        <ThemedText type="title" style={styles.planTitle}>
                          {plan.title}
                        </ThemedText>
                        {listen ? (
                          <QuranGuideClipPlayButton
                            audio={listen}
                            sourceHref="/learn-quran/memorization"
                          />
                        ) : null}
                      </View>
                      <ThemedText type="small" themeColor="mutedForeground">
                        {plan.summary}
                      </ThemedText>
                      <SectionHeader
                        title={t("learnQuran.hifzSurahs")}
                        icon={{
                          ios: "list.bullet",
                          android: "format_list_bulleted",
                          web: "format_list_bulleted",
                        }}
                      />
                      <View style={styles.surahs}>
                        {plan.surahs.map((surah) => (
                          <ThemedText key={surah} type="small">
                            • {surah}
                          </ThemedText>
                        ))}
                      </View>
                      <View style={[styles.tipBox, { backgroundColor: tokens.status.info.soft }]}>
                        <ThemedText type="caption" style={{ color: tokens.status.info.onSoft }}>
                          {plan.tip}
                        </ThemedText>
                      </View>
                      {plan.surahNumbers?.[0] ? (
                        <Button
                          label={t("learnQuran.openInQuran")}
                          variant="secondary"
                          fullWidth
                          onPress={() => {
                            const surah = plan.surahNumbers?.[0];
                            if (surah == null) return;
                            router.push({
                              pathname: "/quran/[surah]",
                              params: { surah: String(surah) },
                            });
                          }}
                        />
                      ) : null}
                      {/* D68: recite the plan's first surah along (long → follow or a section). */}
                      {reciteSurah ? (
                        <ReciteAlongButton passage={reciteSurah} variant="ghost" fullWidth />
                      ) : null}
                    </Card>
                  );
                })}
              </LearnGrid>

              <Button
                label={t("learnQuran.openQuranHifz")}
                variant="primary"
                fullWidth
                onPress={() => router.push("/quran")}
              />
            </LearnReadingChrome>

            <JannahDisclaimer textKey="learnQuran.disclaimer" />
          </Stagger>
        </LearnSplitLayout>
      </LearnContentGate>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  planHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.two,
  },
  planTitle: { flex: 1 },
  surahs: { gap: Spacing.one, marginTop: Spacing.two },
  tipBox: {
    marginTop: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.sm,
    borderCurve: "continuous",
  },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/learn-quran/memorization");
