import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import {
  BlockTitle,
  ReadableView,
  StatLine,
  StatsGroup,
  statsCardStyles,
  useStatisticsFormat,
} from "@/components/statistics/metrics";
import { SalahRateList } from "@/components/statistics/salah-rate-list";
import { StatusDistribution } from "@/components/statistics/status-distribution";
import { RetryCard } from "@/components/ui/retry-card";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { useCategoryHue } from "@/components/ui/use-category-hue";
import { Radius, Spacing } from "@/constants/theme";
import type { StatisticsData } from "@/hooks/use-statistics-data";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { adhkarSetKey } from "@/lib/adhkar-history";
import { SUNNAH_STAT_PRAYERS } from "@/lib/statistics";

type BlockProps = { stats: StatisticsData; wide: boolean };

/**
 * The "This period" blocks under the Trends chart. Wide screens: two columns
 * (status mix and groups | per-salah rates and adhkar); otherwise one column.
 */
export function PeriodBlocks({ stats, wide }: BlockProps) {
  const statusBlock = <StatusMixBlock stats={stats} />;
  const perSalahBlock = <PerSalahBlock stats={stats} />;
  const groups = (
    <>
      <ConsistencyBlock stats={stats} wide={wide} />
      <ZikrQazaBlock stats={stats} wide={wide} />
      <SunnahBlock stats={stats} wide={wide} />
      <MasjidBlock stats={stats} wide={wide} />
    </>
  );
  const adhkarBlock = <AdhkarBlock stats={stats} />;

  if (wide) {
    return (
      <View style={styles.columns}>
        <View style={styles.column}>
          {statusBlock}
          {groups}
        </View>
        <View style={styles.column}>
          {perSalahBlock}
          {adhkarBlock}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.column}>
      {statusBlock}
      {perSalahBlock}
      {groups}
      {adhkarBlock}
    </View>
  );
}

function StatusMixBlock({ stats }: { stats: StatisticsData }) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { formatCount } = useStatisticsFormat();
  const summary = stats.periodSummary;
  const statusTotal =
    summary.completed + summary.delayed + summary.qaza + summary.missed + summary.unlogged;
  return (
    <ReadableView style={statsCardStyles.block}>
      <BlockTitle title={t("statistics.statusMix")} tag={t("statistics.tagPeriod")} />
      <View style={[styles.blockShell, { backgroundColor: colors.muted }]}>
        <StatusDistribution
          formatValue={formatCount}
          segments={[
            {
              key: "completed",
              label: t("statistics.statusOnTime"),
              amount: summary.completed,
              fill: tokens.status.success.color,
            },
            {
              key: "delayed",
              label: t("prayerStatus.delayed"),
              amount: summary.delayed,
              fill: tokens.status.warning.color,
            },
            {
              key: "qaza",
              label: t("prayerStatus.qaza"),
              amount: summary.qaza,
              fill: tokens.status.info.color,
            },
            {
              key: "missed",
              label: t("prayerStatus.missed"),
              amount: summary.missed,
              fill: tokens.status.danger.color,
            },
            {
              key: "unlogged",
              label: t("statistics.statusUnlogged"),
              amount: summary.unlogged,
              fill: tokens.track,
            },
          ]}
          accessibilityLabel={t("statistics.statusMixA11y", {
            completed: formatCount(summary.completed),
            total: formatCount(statusTotal),
          })}
        />
      </View>
    </ReadableView>
  );
}

function PerSalahBlock({ stats }: { stats: StatisticsData }) {
  const { t } = useTranslation();
  const { formatCount } = useStatisticsFormat();
  return (
    <View style={statsCardStyles.block}>
      <BlockTitle
        title={t("statistics.perSalah")}
        hint={t("statistics.perSalahHint")}
        tag={t("statistics.tagPeriod")}
      />
      <SalahRateList rows={stats.rateRows} formatCount={formatCount} />
    </View>
  );
}

function ConsistencyBlock({ stats, wide }: BlockProps) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { formatCount } = useStatisticsFormat();
  const summary = stats.periodSummary;
  return (
    <StatsGroup
      title={t("statistics.consistency")}
      tag={t("statistics.tagPeriod")}
      collapsible={!wide}
      columns={2}
      metrics={[
        {
          value: formatCount(summary.perfectDays),
          label: t("stats.perfectDays"),
          color: tokens.status.success.text,
        },
        {
          value: formatCount(summary.activeDays),
          label: t("stats.activeDays"),
          color: tokens.status.info.text,
        },
        {
          value: formatCount(summary.bestPerfectRun),
          label: t("statistics.longestPerfectRun"),
          color: tokens.status.warning.text,
        },
        {
          value: formatCount(stats.sunnah.jama),
          label: t("statistics.jama"),
          color: colors.accentText,
        },
      ]}
    />
  );
}

function ZikrQazaBlock({ stats, wide }: BlockProps) {
  const { t } = useTranslation();
  const { locale, formatCount } = useStatisticsFormat();
  const rose = useCategoryHue("rose");
  const sky = useCategoryHue("sky");
  return (
    <StatsGroup
      title={t("statistics.zikrAndQaza")}
      tag={t("statistics.tagPeriod")}
      collapsible={!wide}
      defaultExpanded={false}
      columns={2}
      metrics={[
        {
          value: formatCount(stats.zikrInPeriod),
          label: t("statistics.zikrThisPeriod"),
          color: rose.text,
        },
        {
          value: formatCount(stats.zikrAllTime),
          label: t("statistics.zikrAllTime"),
          color: rose.text,
        },
        {
          value: formatCount(stats.qaza.inPeriod),
          label: t("statistics.qazaThisPeriod"),
          color: sky.text,
        },
        {
          value: stats.qaza.perDay.toLocaleString(locale, { maximumFractionDigits: 1 }),
          label: t("statistics.qazaPerDay"),
          color: sky.text,
        },
      ]}
    />
  );
}

/** Tahajjud / Ishraq / Duha prayed this period — only when there are any. */
function SunnahBlock({ stats, wide }: BlockProps) {
  const { t } = useTranslation();
  const { colors } = useThemeTokens();
  const { formatCount } = useStatisticsFormat();
  const { counts } = stats.sunnah;
  if (counts.size === 0) return null;
  return (
    <StatsGroup
      title={t("statistics.sunnah")}
      tag={t("statistics.tagPeriod")}
      collapsible={!wide}
      defaultExpanded={false}
      columns={counts.size >= 3 ? 3 : 2}
      metrics={SUNNAH_STAT_PRAYERS.filter((p) => counts.has(p)).map((p) => ({
        value: formatCount(counts.get(p) ?? 0),
        label: t(`prayers.${p}`),
        color: colors.accentText,
      }))}
    />
  );
}

/** NF-3.11: Salah logged at the masjid — only rendered when the period has any. */
function MasjidBlock({ stats, wide }: BlockProps) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { locale, formatCount } = useStatisticsFormat();
  const { masjidStats } = stats;
  if (masjidStats.count === 0) return null;
  return (
    <StatsGroup
      title={t("masjidLog.statsTitle")}
      tag={t("statistics.tagPeriod")}
      collapsible={!wide}
      defaultExpanded={false}
      columns={2}
      metrics={[
        {
          value: formatCount(masjidStats.count),
          label: t("masjidLog.statsCount"),
          color: colors.accentText,
        },
        {
          value: masjidStats.perWeek.toLocaleString(locale, { maximumFractionDigits: 1 }),
          label: t("masjidLog.statsPerWeek"),
          color: tokens.status.success.text,
        },
      ]}
    />
  );
}

/** Per adhkar set: days done in the period. A failed corpus load says so instead. */
function AdhkarBlock({ stats }: { stats: StatisticsData }) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { formatCount } = useStatisticsFormat();
  const { adhkar } = stats;
  if (adhkar.corpusFailed) {
    return (
      <View style={statsCardStyles.block}>
        <RetryCard error={adhkar.corpusError} onRetry={adhkar.retryCorpus} />
      </View>
    );
  }
  if (!adhkar.hasHistory) return null;
  return (
    <View style={statsCardStyles.block}>
      <BlockTitle
        title={t("statistics.adhkarBySet")}
        hint={t("statistics.adhkarBySetHint")}
        tag={t("statistics.tagPeriod")}
      />
      <View style={[statsCardStyles.detailList, { backgroundColor: colors.muted }]}>
        {adhkar.history.map((row, i) => (
          <TvReadableBlock key={adhkarSetKey(row.scope)}>
            {i > 0 ? (
              <View style={[statsCardStyles.listDivider, { backgroundColor: tokens.hairline }]} />
            ) : null}
            <StatLine
              label={
                row.scope.listId
                  ? row.title || t("zikrLists.listFallbackTitle")
                  : row.scope.prayer
                    ? t("zikrSession.afterPrayerEyebrow", {
                        prayer: t(`prayers.${row.scope.prayer}`),
                      })
                    : t(`zikrCat.${row.scope.categoryId}`)
              }
              value={t("statistics.adhkarDays", {
                done: formatCount(row.doneDays),
                days: formatCount(row.days),
              })}
              color={tokens.status.success.text}
              bar={row.days > 0 ? row.doneDays / row.days : 0}
            />
          </TvReadableBlock>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  columns: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.four,
  },
  column: {
    flex: 1,
    gap: Spacing.four,
  },
  blockShell: {
    borderRadius: Radius.md,
    borderCurve: "continuous",
    padding: Spacing.three,
  },
});
