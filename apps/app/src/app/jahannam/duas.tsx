import type { DuaItem, JahannamDuaEntry } from "@munib-tracker/shared/types";
import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { ReadingCard } from "@/components/content/reading-card";
import {
  LearnColumnsGrid,
  learnColumnsFor,
  useLearnHubLayout,
} from "@/components/jannah/hub-layout";
import { JannahCallout, JannahDisclaimer, JannahDuaBlock } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import { LearnProseText, LearnReadingChrome } from "@/components/reading-typography-context";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { Card } from "@/components/ui/card";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { Radius, Spacing } from "@/constants/theme";
import { useContentCorpus } from "@/hooks/use-content-corpus";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { DUA_CORPUS } from "@/lib/content-loaders";
import {
  ensureJahannamContent,
  getJahannamDuas,
  getJahannamRefugeDua,
  isJahannamContentReady,
} from "@/lib/jahannam";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";
import {
  useDuaFavoritesActions,
  useEnsureDuaFavoritesLoaded,
  useIsFavoriteDua,
} from "@/stores/dua-favorites-store";

function JahannamDuaEntryBlock({
  entry,
  dua,
  index,
}: {
  entry: JahannamDuaEntry;
  dua: DuaItem;
  index: number;
}) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const isFavorite = useIsFavoriteDua(dua.id);
  const { toggle } = useDuaFavoritesActions();

  // One card per dua (G-43): number + context above the reading body, not two cards.
  return (
    <Card>
      <SectionHeader
        title={t("jahannam.duaNumber", { number: index + 1 })}
        icon={{
          ios: "hands.and.sparkles.fill",
          android: "volunteer_activism",
          web: "volunteer_activism",
        }}
      />
      <TvReadableBlock>
        <View style={[styles.context, { backgroundColor: tokens.accentSoft }]}>
          <LearnProseText style={{ color: colors.foreground }}>{entry.context}</LearnProseText>
        </View>
      </TvReadableBlock>
      <ReadingCard
        item={{
          id: dua.id,
          title: dua.title,
          arabic: dua.arabic,
          transliteration: dua.transliteration,
          translation: dua.translation,
          reference: dua.reference,
          audioUri: dua.audioUri,
        }}
        sourceHref="/jahannam/duas"
        surface="jahannam"
        framed={false}
        isFavorite={isFavorite}
        onToggleFavorite={() => toggle(dua.id)}
      />
    </Card>
  );
}

export default function JahannamDuasScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const {
    version: contentVersion,
    ready: contentReady,
    error: contentError,
    retry: retryContent,
  } = useEnsureContent(ensureJahannamContent, isJahannamContentReady);
  // Re-read per locale / overlay pack / once the corpus lands.
  const read = useContentRead(contentVersion);
  const entries = useMemo(() => read(getJahannamDuas), [read]);
  const refugeDua = useMemo(() => read(getJahannamRefugeDua), [read]);
  // A failed catalog load gets Try again (not a page of silently skipped duas).
  const {
    items: duaItems,
    ready: duasCatalogReady,
    failed: duasFailed,
    error: duasError,
    retry: retryDuas,
  } = useContentCorpus(DUA_CORPUS);
  const byId = new Map(duaItems.map((item) => [item.id, item]));
  useEnsureDuaFavoritesLoaded();
  const ready = contentReady && duasCatalogReady && !duasFailed;
  const loadError = contentError ?? (duasFailed ? (duasError ?? true) : null);
  const retryLoad = () => {
    if (contentError) retryContent();
    if (duasFailed) retryDuas();
  };
  const wide = useLearnHubLayout();
  // Wide web / tablets: dua blocks sit two per row.
  const columns = learnColumnsFor(wide.contentWidth, { minCell: 420, gap: Spacing.four, max: 2 });

  const duaBlocks = entries.map((entry, index) => {
    const dua = byId.get(entry.duaId);
    if (!dua) return null;
    return <JahannamDuaEntryBlock key={entry.id} entry={entry} dua={dua} index={index} />;
  });

  return (
    <ScreenLayout
      eyebrow={t("jahannam.eyebrow")}
      title={t("jahannam.duasTitle")}
      subtitle={t("jahannam.duasSubtitle")}
      onBack={() => goBackOrReplace(router, "/jahannam" as Href)}
      maxContentWidth={wide.maxContentWidth}
    >
      <Seo path="/jahannam/duas" />
      <LearnContentGate ready={ready} error={loadError} onRetry={retryLoad}>
        <Stagger>
          <LearnReadingChrome surface="jahannam">
            <JannahCallout tone="info">{t("jahannam.duasLead")}</JannahCallout>

            {refugeDua ? (
              <JannahDuaBlock
                title={t("jahannam.refugeDuaTitle")}
                arabic={refugeDua.arabic}
                transliteration={refugeDua.transliteration}
                translation={refugeDua.translation}
                reference={refugeDua.reference}
              />
            ) : null}

            {columns > 1 ? (
              <LearnColumnsGrid columns={columns} gap={Spacing.four}>
                {duaBlocks}
              </LearnColumnsGrid>
            ) : (
              duaBlocks
            )}
          </LearnReadingChrome>
          <JannahDisclaimer textKey="jahannam.disclaimer" />
        </Stagger>
      </LearnContentGate>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  context: {
    marginTop: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
  },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/jahannam/duas");
