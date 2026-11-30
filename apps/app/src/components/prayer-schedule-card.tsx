import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { DefaultLocationBanner } from "@/components/default-location-banner";
import { PolarTimesNote } from "@/components/polar/polar-times-note";
import { PrayerInfoButton } from "@/components/prayer-info-button";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconWell } from "@/components/ui/icon-well";
import { LabeledIconButton } from "@/components/ui/labeled-icon-button";
import { Pill } from "@/components/ui/pill";
import { PressableScale } from "@/components/ui/pressable-scale";
import { BorderWidth, IconSize, Radius, Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import type { ScheduleItem } from "@/hooks/use-home-hero";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { tTv } from "@/lib/i18n/t-tv";
import { isTV } from "@/lib/platform/is-tv";
import type { PrayerInfoId } from "@/lib/prayer-info";
import type { ScheduleKind } from "@/lib/prayer-times";
import {
  buildScheduleTimelineSegments,
  computeScheduleFocusWindow,
  groupScheduleItemsInOrder,
  SCHEDULE_GROUP_LABEL_KEY,
  type ScheduleEntryStatus,
  type ScheduleGroupId,
  type ScheduleTimelineSegment,
  scheduleEntryIcon,
  scheduleGroupFor,
} from "@/lib/schedule-ui";

export type PrayerScheduleCardProps = {
  schedule: ScheduleItem[];
  nextIn: string;
  nextScheduleId: string | null;
  /** Optional share action shown in the card header (schedule screen). */
  onShare?: () => void;
  shareLoading?: boolean;
  shareGesturePending?: boolean;
  /**
   * `split`: timeline and the flexible (Duha / Tahajjud…) block side by side —
   * for wide screens where the card spans a full content column.
   */
  layout?: "stack" | "split";
};

type RowVisuals = {
  iconTint: string;
  iconBg: string;
  nameColor: string | undefined;
  timeColor: string | undefined;
  rowBg: string;
  borderColor: string;
  opacity: number;
};

function kindRailColor(
  kind: ScheduleKind,
  colors: ReturnType<typeof useThemeTokens>["colors"],
  tokens: ReturnType<typeof useThemeTokens>["tokens"],
): string {
  if (kind === "obligatory") return tokens.status.info.color;
  if (kind === "optional") return tokens.status.warning.color;
  return colors.border;
}

function rowVisuals(
  status: ScheduleEntryStatus,
  kind: ScheduleKind,
  colors: ReturnType<typeof useThemeTokens>["colors"],
  tokens: ReturnType<typeof useThemeTokens>["tokens"],
): RowVisuals {
  if (status === "active") {
    return {
      iconTint: colors.accent,
      iconBg: tokens.accentSoft,
      nameColor: colors.accentText,
      timeColor: colors.accentText,
      rowBg: tokens.accentSoft,
      borderColor: colors.accent,
      opacity: 1,
    };
  }

  if (status === "past") {
    return {
      iconTint: colors.mutedForeground,
      iconBg: colors.muted,
      nameColor: undefined,
      timeColor: undefined,
      rowBg: "transparent",
      borderColor: "transparent",
      opacity: 0.55,
    };
  }

  const tone =
    kind === "obligatory" ? tokens.status.info : kind === "optional" ? tokens.status.warning : null;

  return {
    iconTint: tone?.color ?? colors.mutedForeground,
    iconBg: tone?.soft ?? colors.muted,
    nameColor: undefined,
    timeColor: undefined,
    rowBg: "transparent",
    borderColor: "transparent",
    opacity: 1,
  };
}

function ScheduleLegend() {
  const { t } = useTranslation();
  const { tokens } = useThemeTokens();

  return (
    <View style={styles.legend}>
      <View style={styles.legendItem}>
        <View style={[styles.legendDot, { backgroundColor: tokens.status.info.color }]} />
        <ThemedText type="caption" themeColor="mutedForeground">
          {t("home.scheduleObligatory")}
        </ThemedText>
      </View>
      <View style={styles.legendItem}>
        <View style={[styles.legendDot, { backgroundColor: tokens.status.warning.color }]} />
        <ThemedText type="caption" themeColor="mutedForeground">
          {t("home.scheduleOptional")}
        </ThemedText>
      </View>
    </View>
  );
}

function ScheduleCollapseBar({
  count,
  variant,
  expanded,
  onPress,
}: {
  count: number;
  variant: "past" | "future";
  expanded: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const isPast = variant === "past";
  const tv = isTV();

  const title = expanded
    ? isPast
      ? t("home.scheduleHidePast")
      : t("home.scheduleHideLater")
    : isPast
      ? t("home.scheduleShowPast", { count })
      : t("home.scheduleShowLater", { count });

  const hint = expanded
    ? undefined
    : isPast
      ? tTv(t, "home.scheduleShowPastHint", "home.scheduleShowPastHintTv")
      : tTv(t, "home.scheduleShowLaterHint", "home.scheduleShowLaterHintTv");

  const accessibilityLabel = expanded
    ? isPast
      ? t("home.scheduleHidePastA11y")
      : t("home.scheduleHideLaterA11y")
    : isPast
      ? t("home.scheduleShowPastA11y", { count })
      : t("home.scheduleShowLaterA11y", { count });

  return (
    <PressableScale
      haptic="light"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={hint}
      accessibilityState={{ expanded }}
      scaleTo={0.985}
      onPress={onPress}
      style={[
        styles.collapseBar,
        tv ? styles.collapseBarTv : null,
        {
          backgroundColor: expanded ? colors.muted : tokens.accentSoft,
          // TV: the D-pad ring is the only accent outline (soft fill + hairline at rest).
          borderColor: expanded || tv ? colors.border : colors.accent,
        },
      ]}
    >
      <View style={[styles.collapseIconWrap, { backgroundColor: colors.background }]}>
        <SymbolView
          name={{
            ios: expanded ? "chevron.up.circle.fill" : "ellipsis.circle.fill",
            android: expanded ? "expand_less" : "more_horiz",
            web: expanded ? "expand_less" : "more_horiz",
          }}
          size={16}
          tintColor={expanded ? colors.mutedForeground : colors.accent}
        />
      </View>

      <View style={styles.collapseCopy}>
        <ThemedText type="smallBold" themeColor={expanded ? "foreground" : "foreground"}>
          {title}
        </ThemedText>
        {hint ? (
          <ThemedText type="caption" themeColor="mutedForeground">
            {hint}
          </ThemedText>
        ) : null}
      </View>

      {!expanded ? (
        <View style={[styles.collapseAction, { backgroundColor: colors.accent }]}>
          <ThemedText weight="semibold" type="caption" style={{ color: colors.accentForeground }}>
            {t("common.show")}
          </ThemedText>
          <SymbolView
            name={{
              ios: "chevron.down",
              android: "keyboard_arrow_down",
              web: "keyboard_arrow_down",
            }}
            size={12}
            tintColor={colors.accentForeground}
          />
        </View>
      ) : (
        <SymbolView
          name={{ ios: "chevron.up", android: "keyboard_arrow_up", web: "keyboard_arrow_up" }}
          size={16}
          tintColor={colors.mutedForeground}
        />
      )}
    </PressableScale>
  );
}

function ScheduleTimelineRow({
  item,
  nextIn,
  isNext,
  isLastInTimeline,
  compact = false,
}: {
  item: ScheduleItem;
  nextIn?: string;
  isNext: boolean;
  isLastInTimeline: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const isCurrent = item.active;
  const emphasized = isCurrent || isNext;
  const visuals = rowVisuals(item.status, item.kind, colors, tokens);
  const icon = scheduleEntryIcon(item.id as Parameters<typeof scheduleEntryIcon>[0]);
  const railColor = kindRailColor(item.kind, colors, tokens);
  const spokenTime = item.estimated ? t("polar.timeEstimated", { time: item.time }) : item.time;

  return (
    <View style={[styles.rowWrap, { opacity: visuals.opacity }]}>
      <View style={[styles.rail, compact ? styles.railCompact : null]}>
        <View
          style={[
            styles.railDot,
            compact ? styles.railDotCompact : null,
            {
              backgroundColor: isCurrent ? colors.accent : colors.background,
              borderColor: isCurrent ? colors.accent : isNext ? colors.accent : railColor,
            },
          ]}
        />
        {!isLastInTimeline ? (
          <View style={[styles.railLine, { backgroundColor: colors.border }]} />
        ) : null}
      </View>

      <View
        accessibilityRole="text"
        accessibilityLabel={[
          t(
            isCurrent
              ? "hero.prayerItemActive"
              : isNext
                ? "home.scheduleNextA11y"
                : "hero.prayerItem",
            isNext
              ? { name: item.name, time: spokenTime, countdown: nextIn ?? "" }
              : { name: item.name, time: spokenTime },
          ),
          item.preferred && item.status !== "past" ? item.preferred : null,
        ]
          .filter(Boolean)
          .join(". ")}
        style={[
          styles.row,
          compact ? styles.rowCompact : null,
          emphasized ? styles.rowEmphasized : null,
          {
            backgroundColor: visuals.rowBg,
            borderColor: visuals.borderColor,
          },
        ]}
      >
        <IconWell
          icon={icon}
          size={compact && !emphasized ? 14 : 16}
          well={compact && !emphasized ? 30 : 36}
          radius={Radius.sm}
          tint={visuals.iconTint}
          background={visuals.iconBg}
        />

        <View style={styles.rowBody}>
          <View style={styles.nameRow}>
            <ThemedText
              type={emphasized ? "smallBold" : "small"}
              style={visuals.nameColor ? { color: visuals.nameColor } : undefined}
              themeColor={visuals.nameColor ? undefined : "foreground"}
              numberOfLines={1}
            >
              {item.name}
            </ThemedText>
            {isCurrent ? (
              <Pill
                label={t("home.scheduleCurrent")}
                color={colors.accentForeground}
                background={colors.accent}
                style={styles.statePill}
              />
            ) : null}
            {isNext ? (
              <Pill
                label={t("home.scheduleNext")}
                color={colors.accentForeground}
                background={colors.accent}
                style={styles.statePill}
              />
            ) : null}
          </View>
          {item.status === "flexible" ? (
            <ThemedText type="caption" themeColor="mutedForeground">
              {t("home.scheduleFlexibleHint")}
            </ThemedText>
          ) : null}
          {item.preferred && item.status !== "past" ? (
            <ThemedText type="caption" themeColor="mutedForeground" numberOfLines={2}>
              {item.preferred}
            </ThemedText>
          ) : null}
        </View>

        <View style={styles.timeCol}>
          {isNext && nextIn ? (
            <ThemedText type="caption" style={{ color: colors.accentText }}>
              {nextIn}
            </ThemedText>
          ) : null}
          <ThemedText
            type={emphasized ? "smallBold" : "small"}
            style={[styles.time, visuals.timeColor ? { color: visuals.timeColor } : undefined]}
            themeColor={visuals.timeColor ? undefined : "foreground"}
          >
            {item.time}
          </ThemedText>
          {item.estimated ? (
            <ThemedText type="caption" themeColor="mutedForeground" testID="schedule-estimated">
              {t("polar.estimated")}
            </ThemedText>
          ) : null}
          <PrayerInfoButton
            prayerId={item.id as PrayerInfoId}
            tintColor={visuals.iconTint}
            hitTarget={compact && !emphasized ? 30 : 36}
            showLabel
          />
        </View>
      </View>
    </View>
  );
}

function isLastTimelineItem(
  segments: ScheduleTimelineSegment<ScheduleItem>[],
  index: number,
): boolean {
  for (let i = index + 1; i < segments.length; i++) {
    if (segments[i]?.type === "item") return false;
  }
  return true;
}

/**
 * Indexes of the item segments that start a new group (a collapse bar resets the
 * run). Computed up front — reassigning a render-local from inside the `map`
 * callback made the compiler skip ScheduleTimeline.
 */
function groupHeaderIndexes(segments: ScheduleTimelineSegment<ScheduleItem>[]): Set<number> {
  const starts = new Set<number>();
  let lastGroup: ScheduleGroupId | null = null;
  segments.forEach((segment, index) => {
    if (segment.type !== "item") {
      lastGroup = null;
      return;
    }
    const group = scheduleGroupFor(segment.item.id as Parameters<typeof scheduleGroupFor>[0]);
    if (group !== lastGroup) starts.add(index);
    lastGroup = group;
  });
  return starts;
}

function ScheduleTimeline({
  segments,
  nextScheduleId,
  nextIn,
  pastExpanded,
  futureExpanded,
  onTogglePast,
  onToggleFuture,
}: {
  segments: ScheduleTimelineSegment<ScheduleItem>[];
  nextScheduleId: string | null;
  nextIn: string;
  pastExpanded: boolean;
  futureExpanded: boolean;
  onTogglePast: () => void;
  onToggleFuture: () => void;
}) {
  const { t } = useTranslation();
  const headerAt = groupHeaderIndexes(segments);

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === "collapse-past") {
          return (
            <ScheduleCollapseBar
              key="collapse-past"
              count={segment.count}
              variant="past"
              expanded={pastExpanded}
              onPress={onTogglePast}
            />
          );
        }

        if (segment.type === "collapse-future") {
          return (
            <ScheduleCollapseBar
              key="collapse-future"
              count={segment.count}
              variant="future"
              expanded={futureExpanded}
              onPress={onToggleFuture}
            />
          );
        }

        const group = scheduleGroupFor(segment.item.id as Parameters<typeof scheduleGroupFor>[0]);
        const showHeader = headerAt.has(index);
        const compact = segment.item.status === "past" && !segment.item.active;
        const isLastInTimeline = isLastTimelineItem(segments, index);

        return (
          <View key={segment.item.id}>
            {showHeader ? (
              <ThemedText type="caption" themeColor="mutedForeground" style={styles.groupLabel}>
                {t(SCHEDULE_GROUP_LABEL_KEY[group]).toUpperCase()}
              </ThemedText>
            ) : null}
            <ScheduleTimelineRow
              item={segment.item}
              compact={compact || group === "flexible"}
              isNext={nextScheduleId !== null && segment.item.id === nextScheduleId}
              nextIn={
                nextScheduleId !== null && segment.item.id === nextScheduleId ? nextIn : undefined
              }
              isLastInTimeline={isLastInTimeline}
            />
          </View>
        );
      })}
    </>
  );
}

function ScheduleFlexibleBlock({
  items,
  nextScheduleId,
  nextIn,
}: {
  items: ScheduleItem[];
  nextScheduleId: string | null;
  nextIn: string;
}) {
  const { t } = useTranslation();
  const groups = groupScheduleItemsInOrder(items, (id) =>
    scheduleGroupFor(id as Parameters<typeof scheduleGroupFor>[0]),
  );

  return (
    <>
      {groups.map((group) => (
        <View key={group.group} style={styles.group}>
          <ThemedText type="caption" themeColor="mutedForeground" style={styles.groupLabel}>
            {t(SCHEDULE_GROUP_LABEL_KEY[group.group]).toUpperCase()}
          </ThemedText>
          {group.items.map((item, index) => (
            <ScheduleTimelineRow
              key={item.id}
              item={item}
              compact
              isNext={nextScheduleId !== null && item.id === nextScheduleId}
              nextIn={nextScheduleId !== null && item.id === nextScheduleId ? nextIn : undefined}
              isLastInTimeline={index === group.items.length - 1}
            />
          ))}
        </View>
      ))}
    </>
  );
}

export type ScheduleContextHeaderProps = {
  /** Gregorian (primary) date line, e.g. "Monday 6 July". */
  dateLabel: string;
  /** Optional Hijri (secondary) line. */
  secondaryDateLabel?: string;
  /** Location the times are computed for. */
  locationLabel: string;
  /** Times use the seeded default city (no real location yet). */
  isDefaultLocation: boolean;
  onChangeLocation: () => void;
};

/**
 * Schedule context (P5-06 / B-28): which date and place the times are for,
 * with a "Change" link, plus a warning pill + callout while the times still use
 * the default city.
 */
export function ScheduleContextHeader({
  dateLabel,
  secondaryDateLabel,
  locationLabel,
  isDefaultLocation,
  onChangeLocation,
}: ScheduleContextHeaderProps) {
  const { t } = useTranslation();
  const { colors } = useThemeTokens();

  return (
    <View style={styles.context}>
      <Card>
        <View style={styles.contextRow}>
          <SymbolView
            name={{ ios: "calendar", android: "calendar_month", web: "calendar_month" }}
            size={IconSize.md}
            tintColor={colors.mutedForeground}
          />
          <View style={styles.contextCopy}>
            <ThemedText type="smallBold">{dateLabel}</ThemedText>
            {secondaryDateLabel ? (
              <ThemedText type="caption" themeColor="mutedForeground">
                {secondaryDateLabel}
              </ThemedText>
            ) : null}
          </View>
        </View>
        <View style={[styles.contextRow, styles.contextRowSpaced]}>
          <SymbolView
            name={{ ios: "location.fill", android: "location_on", web: "location_on" }}
            size={IconSize.md}
            tintColor={colors.mutedForeground}
          />
          <View style={styles.contextCopy}>
            <ThemedText type="smallBold">{locationLabel}</ThemedText>
            {isDefaultLocation ? (
              <Pill
                label={t("location.defaultCityPill")}
                tone="warning"
                compact
                icon={{
                  ios: "exclamationmark.triangle.fill",
                  android: "warning",
                  web: "warning",
                }}
                style={styles.contextPill}
              />
            ) : null}
          </View>
          <Button
            variant="ghost"
            size="md"
            label={t("location.changeLocation")}
            accessibilityHint={t("location.changeLocationHint")}
            onPress={onChangeLocation}
          />
        </View>
      </Card>
      {isDefaultLocation ? <DefaultLocationBanner /> : null}
    </View>
  );
}

export function PrayerScheduleCard({
  schedule,
  nextIn,
  nextScheduleId,
  onShare,
  shareLoading = false,
  shareGesturePending = false,
  layout = "stack",
}: PrayerScheduleCardProps) {
  const { t } = useTranslation();
  const { colors } = useThemeTokens();
  const [pastExpanded, setPastExpanded] = useState(false);
  const [futureExpanded, setFutureExpanded] = useState(false);

  const window = useMemo(
    () => computeScheduleFocusWindow(schedule, nextScheduleId),
    [schedule, nextScheduleId],
  );

  const split = layout === "split";

  const segments = useMemo(
    () =>
      buildScheduleTimelineSegments(schedule, window, {
        pastExpanded,
        futureExpanded,
      }),
    [schedule, window, pastExpanded, futureExpanded],
  );

  return (
    <Card>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={styles.headerTitle}>
            <SymbolView
              name={{ ios: "calendar", android: "calendar_month", web: "calendar_month" }}
              size={18}
              tintColor={colors.accent}
            />
            <ThemedText type="subtitle">{t("home.scheduleTitle")}</ThemedText>
          </View>
          {/* Share sheet is phone-only — never offer it on TV. */}
          {onShare && !isTV() ? (
            <LabeledIconButton
              name={{ ios: "square.and.arrow.up", android: "share", web: "share" }}
              label={
                shareGesturePending
                  ? tTv(t, "share.tapToShare", "share.selectToShare")
                  : shareLoading
                    ? t("share.preparing")
                    : t("common.share")
              }
              iconSize={16}
              tintColor={colors.mutedForeground}
              accessibilityLabel={
                shareLoading
                  ? t("share.preparing")
                  : shareGesturePending
                    ? tTv(t, "share.tapToShare", "share.selectToShare")
                    : t("schedule.shareA11y")
              }
              loading={shareLoading}
              loadingLabel={t("share.preparing")}
              onPress={onShare}
            />
          ) : null}
        </View>
        <ScheduleLegend />
        <PolarTimesNote />
      </View>

      <View style={split ? styles.groupsSplit : styles.groups}>
        <View style={split ? styles.splitPane : undefined}>
          <ScheduleTimeline
            segments={segments}
            nextScheduleId={nextScheduleId}
            nextIn={nextIn}
            pastExpanded={pastExpanded}
            futureExpanded={futureExpanded}
            onTogglePast={() => setPastExpanded((value) => !value)}
            onToggleFuture={() => setFutureExpanded((value) => !value)}
          />
        </View>

        {window.flexible.length > 0 ? (
          <View style={split ? styles.splitPane : undefined}>
            <ScheduleFlexibleBlock
              items={window.flexible}
              nextScheduleId={nextScheduleId}
              nextIn={nextIn}
            />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  context: {
    gap: Spacing.three,
    marginBottom: Spacing.four,
  },
  contextRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  contextRowSpaced: {
    marginTop: Spacing.two,
  },
  contextCopy: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
  contextPill: {
    alignSelf: "flex-start",
  },
  header: {
    gap: Spacing.three,
    marginBottom: Spacing.two,
  },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.two,
  },
  headerTitle: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    flex: 1,
    minWidth: 0,
  },
  legend: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.three,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.oneHalf,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: Radius.pill,
  },
  groups: {
    gap: Spacing.half,
  },
  groupsSplit: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.four,
  },
  splitPane: {
    flex: 1,
    minWidth: 0,
  },
  group: {
    gap: Spacing.half,
  },
  groupLabel: {
    letterSpacing: 0.8,
    marginBottom: Spacing.one,
    paddingStart: Spacing.one,
    marginTop: Spacing.one,
  },
  collapseBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingVertical: Spacing.oneHalf,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth * 2,
    marginVertical: Spacing.half,
  },
  collapseBarTv: {
    minHeight: TvLayout.minFocusTarget,
    paddingHorizontal: Spacing.three,
    borderWidth: BorderWidth.hairline,
  },
  collapseIconWrap: {
    width: 28,
    height: 28,
    borderRadius: Radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  collapseCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  collapseAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.half,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.pill,
    borderCurve: "continuous",
  },
  rowWrap: {
    flexDirection: "row",
    gap: Spacing.two,
  },
  rail: {
    width: 12,
    alignItems: "center",
    alignSelf: "stretch",
    paddingTop: Spacing.three,
  },
  railCompact: {
    paddingTop: Spacing.twoHalf,
  },
  railDot: {
    width: 8,
    height: 8,
    borderRadius: Radius.pill,
    borderWidth: BorderWidth.thick,
  },
  railDotCompact: {
    width: 7,
    height: 7,
  },
  railLine: {
    flex: 1,
    width: 2,
    minHeight: Spacing.three,
    marginTop: Spacing.half,
    borderRadius: Radius.pill,
  },
  row: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingVertical: Spacing.oneHalf,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
  },
  rowCompact: {
    paddingVertical: Spacing.one,
    gap: Spacing.oneHalf,
  },
  rowEmphasized: {
    paddingVertical: Spacing.oneHalf,
  },
  rowBody: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: Spacing.oneHalf,
  },
  statePill: {
    paddingVertical: Spacing.half,
    paddingHorizontal: Spacing.oneHalf,
  },
  timeCol: {
    alignItems: "flex-end",
    gap: 1,
    minWidth: 72,
  },
  time: {
    fontVariant: ["tabular-nums"],
  },
});
