import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { MakeUpCard, PracticeCard, ReadingCard } from "@/components/statistics/lifetime-cards";
import { statsCardStyles, useStatisticsFormat } from "@/components/statistics/metrics";
import { JourneyCard, TodayCard } from "@/components/statistics/overview-cards";
import { RawatibStatsCard } from "@/components/statistics/rawatib-stats-card";
import { TrendsCard } from "@/components/statistics/trends-card";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ResponsiveGrid } from "@/components/ui/responsive-grid";
import { RetryCard } from "@/components/ui/retry-card";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { Stagger } from "@/components/ui/stagger";
import { TvScrollView } from "@/components/ui/tv-scroll-view";
import { Breakpoints, Radius, Spacing } from "@/constants/theme";
import { trackReviewInteraction } from "@/features/reviews/lib/reviewEngagementBridge";
import { useContentBottomInset } from "@/hooks/use-content-bottom-inset";
import { useStatisticsData } from "@/hooks/use-statistics-data";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { routeMetadata } from "@/lib/seo/route-metadata";
import type { StatsPeriod } from "@/lib/statistics";

const PERIOD_HINT_KEYS: Record<StatsPeriod, string> = {
  week: "statistics.periodWeek",
  month: "statistics.periodMonth",
  year: "statistics.periodYear",
};

export default function StatisticsScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors } = useThemeTokens();
  const { formatCount, formatShortDate } = useStatisticsFormat();
  const tv = isTV();
  const contentBottomInset = useContentBottomInset();
  const { width } = useWindowDimensions();
  // Wide web / tablets (never TV): cards side by side, blocks in grids.
  const wide = !tv && width >= Breakpoints.wide;
  const [period, setPeriod] = useState<StatsPeriod>("week");
  const stats = useStatisticsData(period);
  const { loaded, loadFailed, isEmpty, range } = stats;

  useFocusEffect(
    useCallback(() => {
      trackReviewInteraction("view_statistics");
    }, []),
  );

  const rangeLabel =
    period === "year"
      ? t(PERIOD_HINT_KEYS.year)
      : t("statistics.periodWithRange", {
          period: t(PERIOD_HINT_KEYS[period]),
          range: `${formatShortDate(range.from)} – ${formatShortDate(range.to)}`,
        });

  // Pinned under the header while the page scrolls: one control for every "This period" block.
  const periodBar = (
    <View style={[styles.periodStick, { backgroundColor: colors.background }]}>
      <View style={styles.periodBar}>
        <SegmentedControl<StatsPeriod>
          options={[
            { id: "week", label: t("statistics.week") },
            { id: "month", label: t("statistics.month") },
            { id: "year", label: t("statistics.year") },
          ]}
          value={period}
          onChange={setPeriod}
          accessibilityLabel={t("statistics.periodLabel")}
        />
        <ThemedText type="caption" themeColor="mutedForeground" style={styles.periodRange}>
          {rangeLabel}
        </ThemedText>
      </View>
    </View>
  );
  const showPeriodBar = loaded && !loadFailed && !isEmpty;

  return (
    <ScreenLayout
      eyebrow={t("statistics.eyebrow")}
      title={t("statistics.title")}
      subtitle={t("statistics.subtitle")}
      onBack={() => goBackOrReplace(router, "/")}
      scrollable={false}
    >
      <Seo path="/statistics" />
      <TvScrollView
        style={styles.scroller}
        stickyHeaderIndices={showPeriodBar ? [0] : undefined}
        contentContainerStyle={{ paddingBottom: contentBottomInset }}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
      >
        {showPeriodBar ? periodBar : null}
        {loadFailed && !loaded ? (
          <RetryCard message={t("statistics.loadFailed")} onRetry={stats.retry} />
        ) : !loaded ? (
          <StatisticsSkeleton />
        ) : isEmpty ? (
          <Card padding="four">
            <EmptyState
              icon={{ ios: "chart.bar.fill", android: "bar_chart", web: "bar_chart" }}
              title={t("statistics.emptyTitle")}
              description={t("statistics.emptyDesc")}
              actionLabel={t("statistics.openTracker")}
              onAction={() => router.push("/tracker")}
            />
          </Card>
        ) : (
          <Stagger>
            <View style={styles.stack}>
              {/* ── Journey + today ─────────────────────────────────────────── */}
              <ResponsiveGrid columns={wide ? 2 : 1} gap={Spacing.four}>
                <JourneyCard wide={wide} />
                <TodayCard wide={wide} today={stats.today} todaySets={stats.adhkar.todaySets} />
              </ResponsiveGrid>

              {/* ── Trends ──────────────────────────────────────────────────── */}
              <TrendsCard stats={stats} period={period} rangeLabel={rangeLabel} wide={wide} />

              {/* ── Sunnah rawatib (NF-3.1) — separate from the fard rates above ── */}
              <RawatibStatsCard
                logs={stats.logs}
                index={stats.index}
                from={range.from}
                to={range.to}
                today={stats.today}
                formatCount={formatCount}
              />

              {/* ── Lifetime make-up (qaza + fasting) and reading ───────────── */}
              <ResponsiveGrid
                columns={wide && stats.hasDebt && stats.hasReadingData ? 2 : 1}
                gap={Spacing.four}
              >
                {stats.hasDebt ? <MakeUpCard stats={stats} wide={wide} /> : null}
                {stats.hasReadingData ? <ReadingCard stats={stats} wide={wide} /> : null}
                {stats.practice.sessions > 0 ? <PracticeCard stats={stats} wide={wide} /> : null}
              </ResponsiveGrid>
            </View>
          </Stagger>
        )}
      </TvScrollView>
    </ScreenLayout>
  );
}

/** Placeholder shapes while the repositories load (avoids a flash of zeros). */
function StatisticsSkeleton() {
  return (
    <View
      style={styles.stack}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {[180, 320, 220].map((height) => (
        <Card key={height} padding="four" style={statsCardStyles.card}>
          <Skeleton width="40%" height={20} />
          <Skeleton height={height - 80} radius={Radius.md} />
          <Skeleton width="70%" height={14} />
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: Spacing.four,
  },
  scroller: { flex: 1 },
  // Sticky wrapper: opaque so scrolled content never shows through the switcher.
  periodStick: { paddingTop: Spacing.one, paddingBottom: Spacing.two },
  periodBar: {
    gap: Spacing.one,
  },
  periodRange: {
    textAlign: "center",
  },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/statistics");
