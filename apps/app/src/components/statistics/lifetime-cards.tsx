import { parseLocalDateString } from "@munib-tracker/shared/utils";
import { type Href, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import {
  BlockTitle,
  LinkRow,
  MetricGrid,
  ReadableView,
  StatLine,
  statsCardStyles,
  useStatisticsFormat,
} from "@/components/statistics/metrics";
import { ThemedText } from "@/components/themed-text";
import { Card } from "@/components/ui/card";
import { IconWell } from "@/components/ui/icon-well";
import { Pill } from "@/components/ui/pill";
import { ProgressBar } from "@/components/ui/progress-bar";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { useCategoryHue } from "@/components/ui/use-category-hue";
import { Spacing } from "@/constants/theme";
import type { StatisticsData } from "@/hooks/use-statistics-data";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { milestoneDescription, milestoneTitle } from "@/lib/achievements-i18n";
import { PRAYER_ICONS } from "@/lib/prayer-ui";

type CardProps = { stats: StatisticsData; wide: boolean };

/** Lifetime make-up: qaza Salah (with a finish projection) and missed fasts. */
export function MakeUpCard({ stats, wide }: CardProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { locale, formatCount, formatPercent } = useStatisticsFormat();
  const { qaza, fasting } = stats;
  const { roza, rozaTotal, ramadanFasts } = fasting;

  return (
    <Card padding="four" style={[statsCardStyles.card, wide ? statsCardStyles.fill : null]}>
      <View style={styles.headerStack}>
        <View style={statsCardStyles.blockTitleRow}>
          <ThemedText type="subtitle" style={statsCardStyles.flex}>
            {t("statistics.debtTitle")}
          </ThemedText>
          <Pill label={t("statistics.tagLifetime")} tone="neutral" compact />
        </View>
        <ThemedText type="caption" themeColor="mutedForeground">
          {t("statistics.debtHint")}
        </ThemedText>
      </View>

      {qaza.total > 0 ? (
        <ReadableView style={statsCardStyles.block}>
          <BlockTitle title={t("statistics.qaza")} />
          <View style={statsCardStyles.progressHeader}>
            <ThemedText type="header" style={{ color: tokens.status.info.text }}>
              {formatPercent(qaza.completed / qaza.total)}
            </ThemedText>
            <ThemedText type="caption" themeColor="mutedForeground" style={statsCardStyles.flex}>
              {t("statistics.madeUpOf", {
                done: formatCount(qaza.completed),
                total: formatCount(qaza.total),
              })}
            </ThemedText>
          </View>
          <ProgressBar
            value={qaza.completed / qaza.total}
            accessibilityLabel={t("a11yProgress.qazaMadeUp")}
            color={tokens.status.info.color}
          />
          <ThemedText type="caption" themeColor="mutedForeground">
            {qaza.remaining === 0
              ? t("statistics.qazaCleared")
              : qaza.projection
                ? t(
                    qaza.projection.basis === "pace"
                      ? "statistics.projectionPace"
                      : "statistics.projectionPlan",
                    {
                      perDay: qaza.projection.perDay.toLocaleString(locale, {
                        maximumFractionDigits: 1,
                      }),
                      date: parseLocalDateString(qaza.projection.finishDate).toLocaleDateString(
                        locale,
                        { month: "long", year: "numeric" },
                      ),
                    },
                  )
                : t("statistics.projectionNone")}
          </ThemedText>
        </ReadableView>
      ) : null}

      {qaza.perPrayer.length > 0 ? (
        <View style={[statsCardStyles.detailList, { backgroundColor: colors.muted }]}>
          {qaza.perPrayer.map((counter, i) => {
            const total = counter.remaining + counter.completed;
            return (
              <TvReadableBlock key={counter.prayerId}>
                {i > 0 ? (
                  <View
                    style={[statsCardStyles.listDivider, { backgroundColor: tokens.hairline }]}
                  />
                ) : null}
                <View style={styles.qazaRow}>
                  <IconWell icon={PRAYER_ICONS[counter.prayerId]} />
                  <View style={styles.qazaCopy}>
                    <ThemedText type="small">{t(`prayers.${counter.prayerId}`)}</ThemedText>
                    <ProgressBar
                      value={total > 0 ? counter.completed / total : 0}
                      accessibilityLabel={t(`prayers.${counter.prayerId}`)}
                      height={4}
                      color={tokens.status.info.color}
                    />
                    <ThemedText type="caption" themeColor="mutedForeground">
                      {t("qaza.rowMeta", {
                        remaining: formatCount(counter.remaining),
                        completed: formatCount(counter.completed),
                      })}
                    </ThemedText>
                  </View>
                </View>
              </TvReadableBlock>
            );
          })}
        </View>
      ) : null}

      {rozaTotal > 0 || ramadanFasts > 0 ? (
        <ReadableView style={statsCardStyles.block}>
          <BlockTitle title={t("statistics.roza")} />
          {rozaTotal > 0 ? (
            <>
              <View style={statsCardStyles.progressHeader}>
                <ThemedText type="header" style={{ color: tokens.status.success.text }}>
                  {formatPercent(roza.completed / rozaTotal)}
                </ThemedText>
                <ThemedText
                  type="caption"
                  themeColor="mutedForeground"
                  style={statsCardStyles.flex}
                >
                  {t("statistics.fastsMadeUpOf", {
                    done: formatCount(roza.completed),
                    total: formatCount(rozaTotal),
                  })}
                </ThemedText>
              </View>
              <ProgressBar
                value={roza.completed / rozaTotal}
                accessibilityLabel={t("a11yProgress.qazaFasts")}
                color={tokens.status.success.color}
              />
            </>
          ) : null}
          {ramadanFasts > 0 ? (
            <StatLine
              label={t("statistics.ramadanFasts")}
              value={formatCount(ramadanFasts)}
              color={tokens.status.success.text}
            />
          ) : null}
        </ReadableView>
      ) : null}
      <View style={statsCardStyles.spacer} />
      <LinkRow label={t("statistics.openQaza")} onPress={() => router.push("/qaza")} />
    </Card>
  );
}

/** Lifetime Qur'an reading coverage and Qur'an / hadith bookmarks. */
export function ReadingCard({ stats, wide }: CardProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { locale, formatCount } = useStatisticsFormat();
  const sky = useCategoryHue("sky");
  const dawn = useCategoryHue("dawn");
  const { reading } = stats;

  return (
    <Card padding="four" style={[statsCardStyles.card, wide ? statsCardStyles.fill : null]}>
      <View style={statsCardStyles.blockTitleRow}>
        <ThemedText type="subtitle" style={statsCardStyles.flex}>
          {t("statistics.reading")}
        </ThemedText>
        <Pill label={t("statistics.tagLifetime")} tone="neutral" compact />
      </View>
      <ReadableView style={statsCardStyles.block}>
        <View style={statsCardStyles.progressHeader}>
          <ThemedText type="header" style={{ color: colors.accentText }}>
            {(reading.ayahsRead / reading.totalAyahs).toLocaleString(locale, {
              style: "percent",
              maximumFractionDigits: 1,
            })}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground" style={statsCardStyles.flex}>
            {t("statistics.ayahsReadOf", {
              read: formatCount(reading.ayahsRead),
              total: formatCount(reading.totalAyahs),
            })}
          </ThemedText>
        </View>
        <ProgressBar
          value={reading.ayahsRead / reading.totalAyahs}
          accessibilityLabel={t("a11yProgress.quranRead")}
          color={colors.accent}
        />
      </ReadableView>
      <ReadableView style={[statsCardStyles.metricShell, { backgroundColor: colors.muted }]}>
        <MetricGrid
          columns={2}
          metrics={[
            {
              value: `${formatCount(reading.surahsCompleted)}/${formatCount(114)}`,
              label: t("statistics.surahsCompleted"),
              color: tokens.status.success.text,
            },
            {
              value: formatCount(reading.surahsStarted),
              label: t("statistics.quranSurahs"),
              color: colors.accentText,
            },
            {
              value: formatCount(stats.quranBookmarks),
              label: t("statistics.quranBookmarks"),
              color: sky.text,
            },
            {
              value: formatCount(stats.hadithBookmarks),
              label: t("statistics.hadithBookmarks"),
              color: dawn.text,
            },
          ]}
        />
      </ReadableView>
      <View style={statsCardStyles.spacer} />
      <LinkRow label={t("statistics.openQuran")} onPress={() => router.push("/quran")} />
    </Card>
  );
}

/** D68 Qur'an practice: minutes, ayahs recited, sessions and personal milestones. */
export function PracticeCard({ stats, wide }: CardProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const { formatCount } = useStatisticsFormat();
  const { practice, recitationBadges } = stats;

  return (
    <Card padding="four" style={[statsCardStyles.card, wide ? statsCardStyles.fill : null]}>
      <ThemedText type="subtitle">{t("handsFreeZikr2.stats.title")}</ThemedText>
      <ReadableView style={[statsCardStyles.metricShell, { backgroundColor: colors.muted }]}>
        <MetricGrid
          columns={2}
          metrics={[
            {
              value: formatCount(practice.minutes),
              label: t("handsFreeZikr2.stats.minutes"),
              color: colors.accentText,
            },
            {
              value: formatCount(practice.ayahsRecited),
              label: t("handsFreeZikr2.stats.ayahsRecited"),
              color: tokens.status.success.text,
            },
            {
              value: formatCount(practice.sessions),
              label: t("handsFreeZikr2.stats.sessions"),
              color: tokens.status.info.text,
            },
            {
              value: formatCount(practice.bestRevisionStreak),
              label: t("handsFreeZikr2.stats.revisionStreak"),
              color: tokens.status.warning.text,
            },
          ]}
        />
      </ReadableView>
      {recitationBadges.length > 0 ? (
        <ReadableView style={statsCardStyles.block}>
          <BlockTitle title={t("handsFreeZikr2.stats.milestones")} />
          {recitationBadges.map((milestone) => (
            <View key={milestone.id}>
              <ThemedText type="smallBold" style={{ color: tokens.status.success.text }}>
                {milestoneTitle(milestone)}
              </ThemedText>
              <ThemedText type="caption" themeColor="mutedForeground">
                {milestoneDescription(milestone)}
              </ThemedText>
            </View>
          ))}
        </ReadableView>
      ) : null}
      <ThemedText type="caption" themeColor="mutedForeground">
        {t("handsFreeZikr2.stats.privacy")}
      </ThemedText>
      <View style={statsCardStyles.spacer} />
      <LinkRow
        label={t("handsFreeZikr2.stats.open")}
        onPress={() => router.push("/quran/practice" as Href)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  /** Title + hint stacked in a column card (no flex: it would collapse there). */
  headerStack: {
    gap: Spacing.half,
  },
  qazaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingVertical: Spacing.two,
  },
  qazaCopy: {
    flex: 1,
    gap: Spacing.one,
  },
});
