import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  LearnColumnsGrid,
  learnColumnsFor,
  useLearnHubLayout,
} from "@/components/jannah/hub-layout";
import { HadithQuote, JannahCallout, JannahDisclaimer } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import { LearnReadingChrome } from "@/components/reading-typography-context";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { Spacing } from "@/constants/theme";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { ensureLastDayContent, getLastDayHadith, isLastDayContentReady } from "@/lib/last-day";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";

export default function LastDayHadithScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const {
    version: contentVersion,
    ready: contentReady,
    error: contentError,
    retry,
  } = useEnsureContent(ensureLastDayContent, isLastDayContentReady);
  // Re-read per locale / overlay pack / once the corpus lands.
  const read = useContentRead(contentVersion);
  const entries = useMemo(() => read(getLastDayHadith), [read]);
  const wide = useLearnHubLayout();
  // Wide web / tablets: hadith entries sit two per row.
  const columns = learnColumnsFor(wide.contentWidth - Spacing.three * 2, { minCell: 380, max: 2 });

  const grouped = useMemo(() => {
    const map = new Map<string, typeof entries>();
    for (const entry of entries) {
      const list = map.get(entry.theme) ?? [];
      list.push(entry);
      map.set(entry.theme, list);
    }
    return map;
  }, [entries]);

  const themes = [...grouped.keys()];

  return (
    <ScreenLayout
      eyebrow={t("lastDay.eyebrow")}
      title={t("lastDay.hadithTitle")}
      subtitle={t("lastDay.hadithSubtitle")}
      onBack={() => goBackOrReplace(router, "/last-day" as Href)}
      maxContentWidth={wide.maxContentWidth}
    >
      <Seo path="/last-day/hadith" />
      <LearnContentGate ready={contentReady} error={contentError} onRetry={retry}>
        <Stagger>
          <JannahCallout tone="info">{t("lastDay.hadithIntro")}</JannahCallout>

          <LearnReadingChrome surface="last_day">
            {themes.map((theme) => {
              const items = grouped.get(theme) ?? [];
              return (
                <Card key={theme}>
                  <SectionHeader
                    title={t(`lastDay.hadithTheme.${theme}`)}
                    icon={{
                      ios: "text.book.closed.fill",
                      android: "auto_stories",
                      web: "auto_stories",
                    }}
                  />
                  <LearnColumnsGrid columns={columns} gap={Spacing.four} style={styles.list}>
                    {items.map((entry) => (
                      <View key={entry.id} style={styles.entry}>
                        {/* The quote alone — the theme card already titles it (G-49). */}
                        <HadithQuote hadith={entry.hadith} />
                        {entry.context ? (
                          <TvReadableBlock>
                            <ThemedText type="caption" themeColor="mutedForeground">
                              {entry.context}
                            </ThemedText>
                          </TvReadableBlock>
                        ) : null}
                      </View>
                    ))}
                  </LearnColumnsGrid>
                </Card>
              );
            })}
          </LearnReadingChrome>

          <JannahDisclaimer textKey="lastDay.disclaimer" />
        </Stagger>
      </LearnContentGate>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  list: { marginTop: Spacing.three },
  entry: { gap: Spacing.two },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/last-day/hadith");
