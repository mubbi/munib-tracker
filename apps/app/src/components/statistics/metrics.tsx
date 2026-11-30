import { parseLocalDateString } from "@munib-tracker/shared/utils";
import { SymbolView } from "expo-symbols";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { ThemedText } from "@/components/themed-text";
import { Pill } from "@/components/ui/pill";
import { PressableScale } from "@/components/ui/pressable-scale";
import { ProgressBar } from "@/components/ui/progress-bar";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { Radius, Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";
import { useChevronForward } from "@/lib/rtl";

export type Metric = {
  value: string | number;
  label: string;
  color?: string;
};

type MetricGridProps = {
  metrics: Metric[];
  columns?: 2 | 3;
};

/** Equal-width metric cells in rows, with hairline dividers between columns and rows. */
export function MetricGrid({ metrics, columns = 2 }: MetricGridProps) {
  const { tokens } = useThemeTokens();
  const rows: Metric[][] = [];
  for (let i = 0; i < metrics.length; i += columns) {
    rows.push(metrics.slice(i, i + columns));
  }

  return (
    <View style={styles.grid}>
      {rows.map((row, rowIndex) => (
        <View key={row.map((m) => m.label).join("-")}>
          {rowIndex > 0 ? (
            <View style={[styles.rowDivider, { backgroundColor: tokens.hairline }]} />
          ) : null}
          <View style={styles.row}>
            {Array.from({ length: columns }).map((_, colIndex) => {
              const metric = row[colIndex];
              return (
                <View key={metric?.label ?? `empty-${colIndex}`} style={styles.cell}>
                  {colIndex > 0 ? (
                    <View style={[styles.colDivider, { backgroundColor: tokens.hairline }]} />
                  ) : null}
                  {metric ? (
                    <View
                      style={styles.cellInner}
                      accessible
                      accessibilityLabel={`${metric.label}: ${metric.value}`}
                    >
                      <ThemedText
                        type="header"
                        style={metric.color ? { color: metric.color } : undefined}
                      >
                        {metric.value}
                      </ThemedText>
                      <ThemedText
                        type="caption"
                        themeColor="mutedForeground"
                        numberOfLines={2}
                        style={styles.metricLabel}
                      >
                        {metric.label}
                      </ThemedText>
                    </View>
                  ) : (
                    <View style={styles.cellInner} />
                  )}
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * A read-only block that is a D-pad stop on TV and keeps its layout `style` on
 * every platform. (`TvReadableBlock` applies `style` on TV only — it renders
 * bare children elsewhere — so layout styles must live on an inner View.)
 */
export function ReadableView({
  children,
  style,
  accessibilityLabel,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  // `TvReadableBlock` is a fragment off-TV, so phone / web need the label on the
  // inner View (a grouped, described summary) — not just on the TV focus stop.
  const describeHere = accessibilityLabel != null && !isTV();
  return (
    <TvReadableBlock accessibilityLabel={accessibilityLabel}>
      <View
        style={style}
        accessible={describeHere ? true : undefined}
        accessibilityLabel={describeHere ? accessibilityLabel : undefined}
      >
        {children}
      </View>
    </TvReadableBlock>
  );
}

type StatsGroupProps = {
  title: string;
  metrics: Metric[];
  columns?: 2 | 3;
  /** "This period" / "Lifetime" — says which window the figures cover. */
  tag?: string;
  /**
   * The title row folds the figures away (phones: the lower sections of a long
   * page). Ignored on TV, where the page is read top to bottom by D-pad.
   */
  collapsible?: boolean;
  /** Initial state when `collapsible`; default expanded. */
  defaultExpanded?: boolean;
};

export function StatsGroup({
  title,
  metrics,
  columns = 2,
  tag,
  collapsible = false,
  defaultExpanded = true,
}: StatsGroupProps) {
  const { colors } = useThemeTokens();
  const foldable = collapsible && !isTV();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const open = !foldable || expanded;
  const titleRow = (
    <View style={styles.groupTitleRow}>
      <ThemedText type="label" themeColor="mutedForeground" style={styles.statLineLabel}>
        {title}
      </ThemedText>
      {tag ? <Pill label={tag} tone="neutral" compact /> : null}
      {foldable ? (
        <SymbolView
          name={
            expanded
              ? { ios: "chevron.up", android: "expand_less", web: "expand_less" }
              : { ios: "chevron.down", android: "expand_more", web: "expand_more" }
          }
          size={14}
          tintColor={colors.mutedForeground}
        />
      ) : null}
    </View>
  );
  // TV: read-only groups are D-pad stops so the remote can scroll the stats page
  // (plain View on phone / web).
  return (
    <ReadableView style={styles.group}>
      {foldable ? (
        <PressableScale
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={tag ? `${title}, ${tag}` : title}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          style={styles.foldRow}
        >
          {titleRow}
        </PressableScale>
      ) : (
        titleRow
      )}
      {open ? (
        <View style={[styles.metricShell, { backgroundColor: colors.muted }]}>
          <MetricGrid metrics={metrics} columns={columns} />
        </View>
      ) : null}
    </ReadableView>
  );
}

/** Number / date formatting shared by the Statistics cards (UI language). */
export function useStatisticsFormat() {
  const { i18n } = useTranslation();
  const locale = i18n.language?.split("-")[0];
  return {
    locale,
    formatCount: (value: number) => value.toLocaleString(locale),
    formatPercent: (value: number) => `${Math.round(value * 100)}%`,
    /** "Mar 4" — period range ends and month-view ticks. */
    formatShortDate: (date: string) =>
      parseLocalDateString(date).toLocaleDateString(locale, { month: "short", day: "numeric" }),
  };
}

/** Section label inside a Statistics card, with an optional hint and window tag. */
export function BlockTitle({ title, hint, tag }: { title: string; hint?: string; tag?: string }) {
  return (
    <View style={statsCardStyles.blockTitle}>
      <View style={statsCardStyles.blockTitleRow}>
        <ThemedText type="label" themeColor="mutedForeground" style={statsCardStyles.flex}>
          {title}
        </ThemedText>
        {tag ? <Pill label={tag} tone="neutral" compact /> : null}
      </View>
      {hint ? (
        <ThemedText type="caption" themeColor="mutedForeground">
          {hint}
        </ThemedText>
      ) : null}
    </View>
  );
}

export function CardDivider() {
  const { tokens } = useThemeTokens();
  return <View style={[styles.cardDivider, { backgroundColor: tokens.hairline }]} />;
}

type StatLineProps = {
  label: string;
  value: string | number;
  color?: string;
  /** 0..1 — renders a thin relative bar under the row when set. */
  bar?: number;
};

export function StatLine({ label, value, color, bar }: StatLineProps) {
  const { colors } = useThemeTokens();
  return (
    <View style={styles.statLine}>
      <View style={styles.statLineMain}>
        <ThemedText type="small" style={styles.statLineLabel} numberOfLines={1}>
          {label}
        </ThemedText>
        <ThemedText type="smallBold" style={color ? { color } : { color: colors.foreground }}>
          {value}
        </ThemedText>
      </View>
      {bar != null ? (
        <ProgressBar value={bar} accessibilityLabel={label} height={3} color={color} />
      ) : null}
    </View>
  );
}

type LinkRowProps = {
  label: string;
  onPress: () => void;
};

export function LinkRow({ label, onPress }: LinkRowProps) {
  const { colors } = useThemeTokens();
  const chevronForward = useChevronForward();
  return (
    <PressableScale
      haptic="light"
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.linkRow, isTV() ? styles.linkRowTv : null]}
    >
      <ThemedText type="smallBold" style={{ color: colors.accentText }}>
        {label}
      </ThemedText>
      <SymbolView name={chevronForward} size={14} tintColor={colors.accent} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  grid: {
    borderRadius: Radius.md,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "stretch",
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
  },
  cell: {
    flex: 1,
    flexDirection: "row",
    alignItems: "stretch",
  },
  colDivider: {
    width: StyleSheet.hairlineWidth,
  },
  cellInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.one,
    gap: Spacing.one,
    minHeight: 72,
  },
  metricLabel: {
    textAlign: "center",
  },
  groupTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  group: {
    gap: Spacing.two,
  },
  foldRow: { minHeight: 44, justifyContent: "center" },
  metricShell: {
    borderRadius: Radius.md,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  cardDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: Spacing.three,
  },
  statLine: {
    gap: Spacing.oneHalf,
    paddingVertical: Spacing.oneHalf,
  },
  statLineMain: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.two,
  },
  statLineLabel: {
    flex: 1,
  },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    paddingTop: Spacing.one,
  },
  linkRowTv: {
    minHeight: TvLayout.minFocusTarget,
    paddingTop: 0,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
  },
});

/** Layout shared by the Statistics screen and its cards. */
export const statsCardStyles = StyleSheet.create({
  /** A card: title, blocks and link rows stacked. */
  card: {
    gap: Spacing.three,
  },
  /** Wide grid cell: stretch the card to the row height. */
  fill: {
    flexGrow: 1,
  },
  /** Pushes the link row to the bottom of a stretched card. */
  spacer: {
    flexGrow: 1,
  },
  flex: {
    flex: 1,
  },
  block: {
    gap: Spacing.two,
  },
  blockTitle: {
    gap: Spacing.half,
  },
  blockTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  metricShell: {
    borderRadius: Radius.md,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  detailList: {
    borderRadius: Radius.md,
    borderCurve: "continuous",
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  listDivider: {
    height: StyleSheet.hairlineWidth,
  },
  progressHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: Spacing.two,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: Spacing.two,
  },
  cardHeaderCopy: {
    flex: 1,
    gap: Spacing.half,
  },
  pill: {
    paddingHorizontal: Spacing.twoHalf,
    paddingVertical: Spacing.oneHalf,
    borderRadius: Radius.pill,
  },
});
