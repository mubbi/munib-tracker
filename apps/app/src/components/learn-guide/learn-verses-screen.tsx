import type { ReadingSurface } from "@munib-tracker/shared/types";
import { type Href, useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { ReferenceLine } from "@/components/content/reference-line";
import { ScriptureMeaning } from "@/components/content/scripture-meaning";
import { QuranAyahBookmarkButton } from "@/components/jannah/bookmark-button";
import {
  LearnColumnsGrid,
  learnColumnsFor,
  useLearnHubLayout,
  useLearnTileStyle,
} from "@/components/jannah/hub-layout";
import { JannahCallout, JannahDisclaimer, LearnActionRow } from "@/components/jannah/primitives";
import { LearnContentGate } from "@/components/learn-content-loading";
import { ReciteAlongButton } from "@/components/quran/recite-along-button";
import { LearnProseText, LearnReadingChrome } from "@/components/reading-typography-context";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { IconWell } from "@/components/ui/icon-well";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { BorderWidth, Spacing } from "@/constants/theme";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { tTv } from "@/lib/i18n/t-tv";
import { goBackOrReplace } from "@/lib/navigation";
import { passageFromRef } from "@/lib/recite-along/passages";
import { useChevronForward } from "@/lib/rtl";

/** A curated Qur'an verse in a Learn guide's verses browser. */
export type LearnVerse = {
  id: string;
  surah: number;
  ayahFrom: number;
  ayahTo?: number;
  /** Reference line, e.g. "Al-Baqarah 2:255". */
  label: string;
  /** English meaning excerpt (D45: rendered through `ScriptureMeaning`). */
  excerpt: string;
  /** Why the verse is here (occasion, battle, theme note). */
  context?: string;
  /** Short tafsir note, shown as "Tafsir: …". */
  tafsirSummary?: string;
};

/** One card of verses (a theme, a battle). */
export type LearnVerseGroup<V extends LearnVerse> = {
  key: string;
  title: string;
  icon: SymbolViewProps["name"];
  verses: V[];
};

/** Section icon for guides that group by something without its own icon. */
export const LEARN_VERSES_DEFAULT_ICON: SymbolViewProps["name"] = {
  ios: "book.closed.fill",
  android: "menu_book",
  web: "menu_book",
};

/** Groups by `keyOf`, in first-appearance order (for data already in reading order). */
export function groupVersesInOrder<V extends LearnVerse>(
  verses: readonly V[],
  keyOf: (verse: V) => string,
  describe: (key: string) => Pick<LearnVerseGroup<V>, "title" | "icon">,
): LearnVerseGroup<V>[] {
  const map = new Map<string, V[]>();
  for (const verse of verses) {
    const key = keyOf(verse);
    const list = map.get(key) ?? [];
    list.push(verse);
    map.set(key, list);
  }
  return [...map].map(([key, list]) => ({ key, ...describe(key), verses: list }));
}

/** Groups into a fixed `order` of keys, dropping empty groups. */
export function groupVersesByOrder<V extends LearnVerse, K extends string>(
  verses: readonly V[],
  order: readonly K[],
  keyOf: (verse: V) => K,
  describe: (key: K) => Pick<LearnVerseGroup<V>, "title" | "icon">,
): LearnVerseGroup<V>[] {
  return order
    .map((key) => ({ key, ...describe(key), verses: verses.filter((v) => keyOf(v) === key) }))
    .filter((group) => group.verses.length > 0);
}

export type LearnVersesScreenProps<V extends LearnVerse> = {
  /** i18n namespace with `eyebrow`, `versesTitle` and `versesSubtitle`. */
  namespace: string;
  /** Intro callout key and its TV variant (`tTv`). */
  introKey: string;
  introTvKey: string;
  /** Disclaimer key under the list (default: the Jannah disclaimer). */
  disclaimerKey?: string;
  /** Route of this screen, for `<Seo>`. */
  seoPath: string;
  /** Back target when there is no history (the guide's hub). */
  backHref: Href;
  /** Reading-typography surface the font controls apply to. */
  surface: ReadingSurface;
  /** The guide's content loader (`ensureXContent` / `isXContentReady`). */
  ensureContent: () => Promise<unknown>;
  isContentReady: () => boolean;
  /**
   * Reads and groups the verses. Called through a content reader, so it re-runs
   * when the language, an overlay pack or the loaded corpus changes.
   */
  groupVerses: (t: TFunction) => LearnVerseGroup<V>[];
};

/** Bookmark + recite along (D68) for one verse row; recite hides where practice is unavailable. */
function VerseActions({ verse }: { verse: LearnVerse }) {
  const passage = passageFromRef(verse);
  return (
    <>
      {passage ? <ReciteAlongButton passage={passage} appearance="icon" /> : null}
      <QuranAyahBookmarkButton surah={verse.surah} ayah={verse.ayahFrom} />
    </>
  );
}

/**
 * The shared "Verses" browser of the Learn guides (Battles, Last Day, Jannah,
 * Jahannam): verses grouped into cards, each row opening the Qur'an reader at
 * the ayah, with bookmark and recite-along actions. Wide web / tablets flow
 * the rows of a card into 2–3 columns.
 */
export function LearnVersesScreen<V extends LearnVerse>({
  namespace,
  introKey,
  introTvKey,
  disclaimerKey,
  seoPath,
  backHref,
  surface,
  ensureContent,
  isContentReady,
  groupVerses,
}: LearnVersesScreenProps<V>) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const content = useEnsureContent(ensureContent, isContentReady);
  const read = useContentRead(content.version);
  const groups = useMemo(() => read(() => groupVerses(t)), [read, groupVerses, t]);
  const tileStyle = useLearnTileStyle();
  const chevronForwardIcon = useChevronForward();
  const wide = useLearnHubLayout();
  const columns = learnColumnsFor(wide.contentWidth - Spacing.three * 2, { minCell: 320, max: 3 });

  return (
    <ScreenLayout
      eyebrow={t(`${namespace}.eyebrow`)}
      title={t(`${namespace}.versesTitle`)}
      subtitle={t(`${namespace}.versesSubtitle`)}
      readingProgress
      onBack={() => goBackOrReplace(router, backHref)}
      maxContentWidth={wide.maxContentWidth}
    >
      <Seo path={seoPath} />
      <LearnContentGate ready={content.ready} error={content.error} onRetry={content.retry}>
        <Stagger>
          <JannahCallout tone="info">{tTv(t, introKey, introTvKey)}</JannahCallout>

          <LearnReadingChrome surface={surface}>
            {groups.map((group) => (
              <Card key={group.key}>
                <SectionHeader title={group.title} icon={group.icon} />
                <LearnColumnsGrid
                  columns={columns}
                  gap={Spacing.three}
                  stackGap={0}
                  style={styles.list}
                >
                  {group.verses.map((verse, index) => (
                    <LearnActionRow
                      key={verse.id}
                      accessibilityRole="link"
                      onPress={() =>
                        router.push({
                          pathname: "/quran/[surah]",
                          params: { surah: String(verse.surah), ayah: String(verse.ayahFrom) },
                        })
                      }
                      style={[
                        styles.row,
                        columns > 1
                          ? tileStyle
                          : index > 0 && {
                              borderTopColor: tokens.hairline,
                              borderTopWidth: BorderWidth.hairline,
                            },
                      ]}
                      actions={<VerseActions verse={verse} />}
                      trailing={
                        <SymbolView
                          name={chevronForwardIcon}
                          size={14}
                          tintColor={colors.mutedForeground}
                        />
                      }
                    >
                      <IconWell
                        icon={{ ios: "book.fill", android: "menu_book", web: "menu_book" }}
                        tint={colors.accent}
                        well={36}
                        size={16}
                      />
                      <View style={styles.copy}>
                        <ReferenceLine reference={verse.label} />
                        <ScriptureMeaning english={verse.excerpt} quranRef={verse}>
                          {(text) => <LearnProseText>{text}</LearnProseText>}
                        </ScriptureMeaning>
                        {verse.context ? (
                          <ThemedText type="caption" themeColor="mutedForeground">
                            {verse.context}
                          </ThemedText>
                        ) : null}
                        {verse.tafsirSummary ? (
                          <ThemedText type="caption" themeColor="mutedForeground">
                            {t("learnKit.tafsirNote", { text: verse.tafsirSummary })}
                          </ThemedText>
                        ) : null}
                      </View>
                    </LearnActionRow>
                  ))}
                </LearnColumnsGrid>
              </Card>
            ))}
          </LearnReadingChrome>

          <JannahDisclaimer textKey={disclaimerKey} />
        </Stagger>
      </LearnContentGate>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  list: { marginTop: Spacing.three },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.two,
    paddingVertical: Spacing.three,
  },
  copy: { flex: 1, gap: Spacing.one },
});
