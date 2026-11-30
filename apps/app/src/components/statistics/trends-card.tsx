import { OBLIGATORY_PRAYERS } from "@munib-tracker/shared/constants";
import { parseLocalDateString } from "@munib-tracker/shared/utils";
import { useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import type { TFunction } from "i18next";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { BarChart, type BarDatum, DENSE_BAR_COUNT } from "@/components/charts/bar-chart";
import { CardDivider, LinkRow, statsCardStyles } from "@/components/statistics/metrics";
import { PeriodBlocks } from "@/components/statistics/period-blocks";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { BorderWidth, Radius, Spacing } from "@/constants/theme";
import type { StatisticsData } from "@/hooks/use-statistics-data";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";
import {
  type DayPoint,
  localizedWeekdayName,
  type MonthPoint,
  type PrayerDayIndex,
  type StatisticsInsight,
  type StatsPeriod,
} from "@/lib/statistics";

const COMPARE_KEYS: Record<StatsPeriod, string> = {
  week: "statistics.compareWeek",
  month: "statistics.compareMonth",
  year: "statistics.compareYear",
};

const INSIGHT_ICONS: Record<StatisticsInsight["key"], SymbolViewProps["name"]> = {
  strongest: { ios: "star.fill", android: "star", web: "star" },
  weakest: { ios: "leaf.fill", android: "eco", web: "eco" },
  weekday: { ios: "calendar", android: "calendar_today", web: "calendar_today" },
  run: { ios: "flame.fill", android: "local_fire_department", web: "local_fire_department" },
  excused: { ios: "pause.circle.fill", android: "pause_circle", web: "pause_circle" },
};

/** The localized chip text for one insight. */
function insightText(
  insight: StatisticsInsight,
  t: TFunction,
  locale: string | undefined,
  formatCount: (value: number) => string,
): string {
  switch (insight.key) {
    case "strongest":
      return t("statistics.insightStrongest", {
        salah: t(`prayers.${insight.prayerId}`),
        percent: insight.percent,
      });
    case "weakest":
      return t("statistics.insightWeakest", {
        salah: t(`prayers.${insight.prayerId}`),
        percent: insight.percent,
      });
    case "weekday":
      return t("statistics.insightBestDay", { day: localizedWeekdayName(insight.weekday, locale) });
    case "run":
      return t("statistics.insightPerfectRun", { value: formatCount(insight.days) });
    case "excused":
      return t("statistics.insightExcused", { value: formatCount(insight.days) });
  }
}

function dayDate(date: string, locale: string | undefined): string {
  return parseLocalDateString(date).toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/**
 * Bars for the period: one per month in the year view, else one per day
 * (weekday labels for a week, three date ticks for a month), each with a
 * spoken summary. Every input is a parameter, so a language change re-labels.
 */
function buildChart({
  period,
  points,
  months,
  index,
  locale,
  t,
}: {
  period: StatsPeriod;
  points: DayPoint[];
  months: MonthPoint[] | null;
  index: PrayerDayIndex;
  locale: string | undefined;
  t: TFunction;
}): BarDatum[] {
  if (months) {
    return months.map((month) => {
      const name = new Date(2000, month.month, 1).toLocaleDateString(locale, { month: "long" });
      const narrow = new Date(2000, month.month, 1).toLocaleDateString(locale, {
        month: "narrow",
      });
      return {
        label: narrow,
        value: month.level ?? 0,
        tone:
          month.future || month.level == null ? "muted" : month.isCurrent ? "highlight" : "default",
        accessibilityLabel:
          month.level == null
            ? t("statistics.monthNoData", { month: name })
            : t("statistics.monthDetail", {
                month: name,
                percent: Math.round(month.level * 100),
              }),
      };
    });
  }
  const tickIndexes =
    period === "month"
      ? new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])
      : null;
  return points.map((point, i) => {
    const d = parseLocalDateString(point.date);
    const day = index.days.get(point.date);
    let label = "";
    if (period === "week") label = d.toLocaleDateString(locale, { weekday: "short" });
    else if (tickIndexes?.has(i)) {
      label = d.toLocaleDateString(locale, { month: "short", day: "numeric" });
    }
    const date = dayDate(point.date, locale);
    const accessibilityLabel = point.excused
      ? t("statistics.dayExcused", { date })
      : point.beforeStart
        ? t("statistics.dayNotTracked", { date })
        : day
          ? t("statistics.dayDetail", {
              date,
              done: day.completed,
              total: OBLIGATORY_PRAYERS.length,
            })
          : t("statistics.dayNotLogged", { date });
    return {
      label,
      value: point.level,
      tone: point.excused
        ? "excused"
        : point.beforeStart
          ? "muted"
          : point.isToday
            ? "highlight"
            : "default",
      accessibilityLabel,
    };
  });
}

/**
 * Trends for the selected period: the on-time chart (tap a bar for its detail),
 * its legend, insight chips and the "This period" blocks.
 */
export function TrendsCard({
  stats,
  period,
  rangeLabel,
  wide,
}: {
  stats: StatisticsData;
  period: StatsPeriod;
  /** "This week · Mar 4 – Mar 10" — also read in the chart summary. */
  rangeLabel: string;
  wide: boolean;
}) {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const tv = isTV();
  const locale = i18n.language?.split("-")[0];
  const formatCount = (value: number) => value.toLocaleString(locale);
  // The inspected bar belongs to one period: switching period clears it (state
  // adjusted during render, so no extra effect pass).
  const [selectedBar, setSelectedBar] = useState<number | null>(null);
  const [barPeriod, setBarPeriod] = useState(period);
  if (barPeriod !== period) {
    setBarPeriod(period);
    setSelectedBar(null);
  }

  const { points, months, index, average, delta, insights } = stats;
  // Compiler-memoized on its arguments (locale and `t` included), so it re-labels on a language change.
  const chart = buildChart({ period, points, months, index, locale, t });
  const denseChart = chart.length > DENSE_BAR_COUNT;
  const selectedDetail = selectedBar != null ? chart[selectedBar]?.accessibilityLabel : null;

  return (
    <Card padding="four" style={statsCardStyles.card}>
      <View style={statsCardStyles.cardHeader}>
        <View style={statsCardStyles.cardHeaderCopy}>
          <ThemedText type="subtitle">{t("statistics.trends")}</ThemedText>
        </View>
        <View style={styles.pillColumn}>
          {average != null ? (
            <View style={[statsCardStyles.pill, { backgroundColor: tokens.status.success.soft }]}>
              <ThemedText type="smallBold" style={{ color: tokens.status.success.text }}>
                {t("statistics.avgOnTime", { percent: Math.round(average * 100) })}
              </ThemedText>
            </View>
          ) : null}
          {delta != null ? (
            <ThemedText
              type="caption"
              style={{
                color:
                  delta > 0
                    ? tokens.status.success.text
                    : delta < 0
                      ? tokens.status.danger.text
                      : colors.mutedForeground,
              }}
            >
              {t(COMPARE_KEYS[period], {
                delta: `${delta > 0 ? "▲" : delta < 0 ? "▼" : "•"} ${Math.abs(delta)}%`,
              })}
            </ThemedText>
          ) : null}
        </View>
      </View>

      <BarChart
        data={chart}
        color={tokens.status.success.color}
        height={period === "week" ? 132 : 120}
        emptyLabel={t("statistics.chartEmpty")}
        average={average}
        selectedIndex={selectedBar}
        onSelect={(i) => setSelectedBar((current) => (current === i ? null : i))}
        summaryLabel={t("statistics.chartSummary", {
          range: rangeLabel,
          percent: average != null ? Math.round(average * 100) : 0,
        })}
      />

      <View style={styles.chartFooter}>
        {selectedDetail && !denseChart ? (
          <ThemedText type="smallBold" style={styles.chartDetail}>
            {selectedDetail}
          </ThemedText>
        ) : (
          <View style={styles.legendRow}>
            <LegendKey
              swatch={
                <View
                  style={[
                    styles.legendSwatch,
                    styles.legendToday,
                    { borderColor: tokens.status.success.color },
                  ]}
                />
              }
              label={
                period === "year" ? t("statistics.legendThisMonth") : t("statistics.legendToday")
              }
            />
            {period !== "year" ? (
              <LegendKey
                swatch={
                  <View
                    style={[
                      styles.legendSwatch,
                      styles.legendExcused,
                      { borderColor: colors.mutedForeground },
                    ]}
                  />
                }
                label={t("statistics.legendExcused")}
              />
            ) : null}
            <LegendKey
              swatch={
                <View style={[styles.legendLine, { borderColor: tokens.status.success.color }]} />
              }
              label={t("statistics.legendAverage")}
            />
            {!tv && !denseChart ? (
              <ThemedText type="caption" themeColor="mutedForeground">
                {period === "year" ? t("statistics.tapMonthHint") : t("statistics.tapBarHint")}
              </ThemedText>
            ) : null}
          </View>
        )}
      </View>

      {insights.length > 0 ? (
        <View style={styles.insights}>
          {insights.map((insight) => {
            const tone = tokens.status[insight.tone];
            return (
              <View key={insight.key} style={[styles.insight, { backgroundColor: tone.soft }]}>
                <SymbolView name={INSIGHT_ICONS[insight.key]} size={14} tintColor={tone.onSoft} />
                <ThemedText type="caption" style={{ color: tone.onSoft }}>
                  {insightText(insight, t, locale, formatCount)}
                </ThemedText>
              </View>
            );
          })}
        </View>
      ) : null}

      <CardDivider />

      <PeriodBlocks stats={stats} wide={wide} />
      <LinkRow label={t("statistics.openCalendar")} onPress={() => router.push("/calendar")} />
    </Card>
  );
}

function LegendKey({ swatch, label }: { swatch: ReactNode; label: string }) {
  return (
    <View style={styles.legendKey}>
      {swatch}
      <ThemedText type="caption" themeColor="mutedForeground">
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  pillColumn: {
    alignItems: "flex-end",
    gap: Spacing.one,
    flexShrink: 1,
  },
  chartFooter: {
    minHeight: 24,
    justifyContent: "center",
  },
  chartDetail: {
    textAlign: "center",
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: Spacing.three,
    rowGap: Spacing.one,
  },
  legendKey: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
  },
  legendSwatch: {
    width: 12,
    height: 12,
    borderRadius: 3,
  },
  legendToday: {
    borderWidth: BorderWidth.thick,
  },
  legendExcused: {
    borderWidth: BorderWidth.thin,
    borderStyle: "dashed",
  },
  legendLine: {
    width: 14,
    borderTopWidth: BorderWidth.thin,
    borderStyle: "dashed",
  },
  insights: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.two,
  },
  insight: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.oneHalf,
    paddingHorizontal: Spacing.twoHalf,
    paddingVertical: Spacing.oneHalf,
    borderRadius: Radius.pill,
  },
});
