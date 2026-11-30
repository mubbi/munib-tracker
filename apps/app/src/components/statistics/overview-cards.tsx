import { OBLIGATORY_PRAYERS, WITR_PRAYER } from "@munib-tracker/shared/constants";
import type { PrayerId } from "@munib-tracker/shared/types";
import { parseLocalDateString } from "@munib-tracker/shared/utils";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import {
  LinkRow,
  type Metric,
  MetricGrid,
  ReadableView,
  statsCardStyles,
  useStatisticsFormat,
} from "@/components/statistics/metrics";
import { TodaySalahStrip } from "@/components/statistics/today-salah-strip";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { ProgressBar } from "@/components/ui/progress-bar";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { useCategoryHue } from "@/components/ui/use-category-hue";
import { Radius, Spacing } from "@/constants/theme";
import { tvDp } from "@/constants/tv-density";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";
import {
  useAchievementStats,
  useDailySummary,
  useDayExcused,
  useDevotionProgress,
  useStreak,
  useTodayPrayers,
} from "@/stores/tracker-store";

const TODAY_STRIP_PRAYERS: PrayerId[] = [...OBLIGATORY_PRAYERS, WITR_PRAYER];

/** Devotion level ("Noor") and the lifetime streak / salah / perfect-day figures. */
export function JourneyCard({ wide }: { wide: boolean }) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { formatCount } = useStatisticsFormat();
  const streak = useStreak();
  const devotion = useDevotionProgress();
  const achievementStats = useAchievementStats();
  const tv = isTV();

  const lifetimeMetrics: Metric[] = [
    {
      value: formatCount(streak),
      label: t("statistics.streak"),
      color: tokens.status.warning.text,
    },
    {
      value: formatCount(achievementStats.bestStreak),
      label: t("statistics.bestStreak"),
      color: tokens.status.warning.text,
    },
    {
      value: formatCount(achievementStats.prayersCompleted),
      label: t("statistics.salahOnTime"),
      color: tokens.status.success.text,
    },
    {
      value: formatCount(achievementStats.perfectDays),
      label: t("statistics.perfectDays"),
      color: tokens.status.info.text,
    },
  ];

  return (
    <Card padding="four" style={[statsCardStyles.card, wide ? statsCardStyles.fill : null]}>
      <ReadableView style={styles.heroRow}>
        <View
          style={[
            styles.devotionBadge,
            tv ? { width: tvDp(64), height: tvDp(64) } : null,
            { backgroundColor: tokens.status.warning.soft },
          ]}
        >
          <ThemedText type="title" style={{ color: tokens.status.warning.text }}>
            {devotion.level}
          </ThemedText>
        </View>
        <View style={styles.heroCopy}>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("achievements.devotion")}
          </ThemedText>
          <ThemedText type="subtitle">
            {t("achievements.devotionLevel", { level: devotion.level })}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("achievements.devotionNoor", {
              current: formatCount(devotion.noor - devotion.noorForCurrentLevel),
              next: formatCount(devotion.noorForNextLevel - devotion.noorForCurrentLevel),
            })}
          </ThemedText>
        </View>
      </ReadableView>
      <ProgressBar
        value={devotion.progress}
        accessibilityLabel={t("a11yProgress.devotionLevel")}
        color={tokens.status.warning.color}
      />
      <Pill label={t("statistics.tagLifetime")} tone="neutral" compact style={styles.tagStart} />
      <ReadableView style={[statsCardStyles.metricShell, { backgroundColor: colors.muted }]}>
        <MetricGrid metrics={lifetimeMetrics} columns={2} />
      </ReadableView>
      <LinkRow
        label={t("statistics.viewAchievements")}
        onPress={() => router.push("/achievements")}
      />
    </Card>
  );
}

/** Today's Salah strip plus the day's Salah, adhkar-set and qaza tallies. */
export function TodayCard({
  wide,
  today,
  todaySets,
}: {
  wide: boolean;
  /** `YYYY-MM-DD` (local). */
  today: string;
  /** Adhkar sets done on the current adhkar day; `null` until the corpus loads. */
  todaySets: { done: number; total: number } | null;
}) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { locale } = useStatisticsFormat();
  const summary = useDailySummary();
  const todayPrayers = useTodayPrayers();
  const excusedToday = useDayExcused();
  const rose = useCategoryHue("rose");
  const sky = useCategoryHue("sky");

  const qazaTodayValue =
    summary.qazaTargetToday > 0
      ? `${summary.qazaCompletedToday}/${summary.qazaTargetToday}`
      : `${summary.qazaCompletedToday}`;
  const todayMetrics: Metric[] = [
    {
      value: `${summary.salahCompleted}/${summary.salahTotal}`,
      label: t("statistics.todayPrayers"),
      color: tokens.status.success.text,
    },
    {
      value: todaySets ? `${todaySets.done}/${todaySets.total}` : "—",
      label: t("statistics.todayAdhkarSets"),
      color: rose.text,
    },
    { value: qazaTodayValue, label: t("statistics.todayQaza"), color: sky.text },
  ];

  return (
    <Card padding="four" style={[statsCardStyles.card, wide ? statsCardStyles.fill : null]}>
      <View style={statsCardStyles.cardHeader}>
        <View style={statsCardStyles.cardHeaderCopy}>
          <ThemedText type="subtitle">{t("statistics.today")}</ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {parseLocalDateString(today).toLocaleDateString(locale, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </ThemedText>
        </View>
        {excusedToday ? (
          <View style={[statsCardStyles.pill, { backgroundColor: tokens.status.info.soft }]}>
            <ThemedText type="smallBold" style={{ color: tokens.status.info.text }}>
              {t("statistics.todayExcused")}
            </ThemedText>
          </View>
        ) : null}
      </View>
      <TvReadableBlock>
        <TodaySalahStrip prayers={TODAY_STRIP_PRAYERS} statuses={todayPrayers.status} />
      </TvReadableBlock>
      <ReadableView style={[statsCardStyles.metricShell, { backgroundColor: colors.muted }]}>
        <MetricGrid metrics={todayMetrics} columns={3} />
      </ReadableView>
      <View style={statsCardStyles.spacer} />
      <LinkRow label={t("statistics.openTracker")} onPress={() => router.push("/tracker")} />
    </Card>
  );
}

const styles = StyleSheet.create({
  heroRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
  },
  devotionBadge: {
    width: 64,
    height: 64,
    borderRadius: Radius.lg,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  heroCopy: {
    flex: 1,
    gap: Spacing.half,
  },
  tagStart: {
    alignSelf: "flex-start",
  },
});
