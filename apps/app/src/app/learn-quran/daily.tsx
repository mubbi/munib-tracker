import { parseLocalDateString } from "@munib-tracker/shared/utils";
import { useRouter } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, type TextStyle, View } from "react-native";
import { ScriptureMeaning } from "@/components/content/scripture-meaning";
import { JannahActionSteps, JannahTakeaway } from "@/components/jannah/primitives";
import { JannahCallout, LearnTopicArticle } from "@/components/learn-guide";
import { ReciteAlongButton } from "@/components/quran/recite-along-button";
import { QuranAyahPlayButton } from "@/components/quran-guide/ayah-play-button";
import { QuranGuideTopicAside } from "@/components/quran-guide/quran-guide-aside";
import { LearnProseText } from "@/components/reading-typography-context";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SectionHeader } from "@/components/ui/section-header";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { Radius, Spacing } from "@/constants/theme";
import { useContentRead } from "@/hooks/use-content-read";
import { useEnsureContent } from "@/hooks/use-ensure-content";
import { useGuideContentReportRef } from "@/hooks/use-guide-content-report-ref";
import { useRecitedAyahInRange } from "@/hooks/use-recitation-follow";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useToday } from "@/hooks/use-today";
import {
  ensureQuranGuideContent,
  getQuranGuideDailyLessonForDate,
  isQuranGuideContentReady,
} from "@/lib/quran-guide";
import { passageFromRef } from "@/lib/recite-along/passages";
import { routeMetadata } from "@/lib/seo/route-metadata";

export default function LearnQuranDailyScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const {
    version: contentVersion,
    ready: contentReady,
    error: contentError,
    retry: retryContent,
  } = useEnsureContent(ensureQuranGuideContent, isQuranGuideContentReady);
  // Re-read per locale / overlay pack / corpus load, and when the local date
  // rolls over while the screen is open (a bare call would be cached for good).
  const today = useToday();
  const read = useContentRead(contentVersion);
  const lesson = useMemo(() => {
    // Local noon: a midnight anchor can land a day early across a DST change.
    const day = parseLocalDateString(today);
    day.setHours(12);
    return read(() => getQuranGuideDailyLessonForDate(day));
  }, [read, today]);
  const recitePassage = lesson ? passageFromRef(lesson) : null;
  const dailyTitle = t("learnQuran.dailyTitle");
  const dailySubtitle = t("learnQuran.dailySubtitle");
  const topic = useMemo(
    () => (lesson ? { id: "daily", title: dailyTitle, summary: dailySubtitle } : undefined),
    [lesson, dailyTitle, dailySubtitle],
  );
  // "Report a mistake" link (route /learn-quran/daily), as before the redesign.
  const contentRef = useGuideContentReportRef("learn_quran", topic, "/learn-quran");

  return (
    <LearnTopicArticle
      ns="learnQuran"
      basePath="/learn-quran"
      topic={topic}
      ready={contentReady}
      error={contentError}
      onRetry={retryContent}
      surface="learn_quran"
      contentRef={contentRef}
      aside={() => <QuranGuideTopicAside currentId="daily-lessons" />}
    >
      {() =>
        lesson ? (
          <>
            <JannahCallout tone="info">{t("learnQuran.dailyIntro")}</JannahCallout>

            <Card>
              <View style={styles.excerptHeader}>
                <ThemedText type="caption" themeColor="mutedForeground" style={styles.excerptLabel}>
                  {lesson.label}
                </ThemedText>
                <QuranAyahPlayButton
                  surah={lesson.surah}
                  ayahFrom={lesson.ayahFrom}
                  ayahTo={lesson.ayahTo}
                  sourceHref="/learn-quran/daily"
                />
              </View>
              <DailyLessonArabic lesson={lesson} style={styles.arabic} />
              <ScriptureMeaning english={lesson.translation} quranRef={lesson}>
                {(text) => <LearnProseText style={styles.translation}>{text}</LearnProseText>}
              </ScriptureMeaning>
            </Card>

            <JannahTakeaway text={lesson.context} />

            <TvReadableBlock>
              <Card>
                <SectionHeader
                  title={t("learnQuran.reflectionTitle")}
                  icon={{ ios: "heart.text.square.fill", android: "favorite", web: "favorite" }}
                />
                <LearnProseText themeColor="mutedForeground" style={styles.block}>
                  {lesson.reflection}
                </LearnProseText>
              </Card>
            </TvReadableBlock>

            <JannahActionSteps steps={[lesson.action]} />

            <Button
              label={t("learnQuran.openInQuran")}
              variant="primary"
              fullWidth
              onPress={() =>
                router.push({
                  pathname: "/quran/[surah]",
                  params: { surah: String(lesson.surah), ayah: String(lesson.ayahFrom) },
                })
              }
            />
            {/* D68: recite today's ayahs with the on-device listener (hidden on TV). */}
            {recitePassage ? <ReciteAlongButton passage={recitePassage} fullWidth /> : null}
          </>
        ) : null
      }
    </LearnTopicArticle>
  );
}

/**
 * The lesson's Arabic, banded while one of its ayahs is being recited (the
 * excerpt may be part of an ayah, so it follows by ayah, not word by word).
 */
function DailyLessonArabic({
  lesson,
  style,
}: {
  lesson: { surah: number; ayahFrom: number; ayahTo?: number; excerpt: string };
  style: TextStyle;
}) {
  const { tokens } = useThemeTokens();
  const reciting = useRecitedAyahInRange(lesson.surah, lesson.ayahFrom, lesson.ayahTo) != null;
  return (
    <ThemedText
      type="arabic"
      testID={reciting ? "daily-lesson-reciting" : undefined}
      style={[
        style,
        reciting ? { backgroundColor: tokens.recitation.ayah, borderRadius: Radius.sm } : null,
      ]}
    >
      {lesson.excerpt}
    </ThemedText>
  );
}

const styles = StyleSheet.create({
  excerptHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.two,
  },
  excerptLabel: { flex: 1 },
  arabic: { fontSize: 26, lineHeight: 44, marginTop: Spacing.two },
  translation: { marginTop: Spacing.two },
  block: { marginTop: Spacing.three },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/learn-quran/daily");
