import type { ZikrItem } from "@munib-tracker/shared/types";
import { SymbolView } from "expo-symbols";
import { memo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { ThemedText } from "@/components/themed-text";
import { IconButton } from "@/components/ui/icon-button";
import { ListIndexBadge } from "@/components/ui/list-index-badge";
import { Pill } from "@/components/ui/pill";
import { PressableScale } from "@/components/ui/pressable-scale";
import { BorderWidth, Radius, Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";
import { useChevronForward } from "@/lib/rtl";
import { zikrTarget } from "@/lib/zikr-count-key";

const CHEVRON_SIZE = 14;
const FAVORITE_SIZE = 18;
const FAVORITE_HIT = 44;
const ROW_GAP = Spacing.twoHalf;
const ROW_PADDING_V = Spacing.twoHalf;
/**
 * Phone / web: the meta line (status pills) shares its height with the action
 * buttons overlaid at its end. A little shorter than the 44pt hit box, which
 * bleeds evenly into the row's bottom padding.
 */
const META_MIN_HEIGHT = 36;

type ZikrRowProps = {
  item: ZikrItem;
  /** 1-based position in the source list (category, favorites order, etc.). */
  index?: number;
  isFavorite?: boolean;
  /** Stable id-taking handlers so memoized rows keep their prop identity. */
  onPress: (id: string) => void;
  onToggleFavorite?: (id: string) => void;
  /** Opens the zikr detail (info icon); the row itself opens the guided session. */
  onInfo?: (id: string) => void;
  /** Optional category pill shown in cross-category search results. */
  categoryLabel?: string;
  /** Today's completion for the active prayer scope. */
  completed?: boolean;
  /** e.g. "3/5" when tracking across multiple salah slots. */
  progressLabel?: string;
  /** TV: initial D-pad focus (first row of a list). No-op on phone/web. */
  preferredFocus?: boolean;
  /** Repetitions in this context (e.g. the Quls ×3 after Fajr); defaults to the item's own. */
  target?: number;
  /** Weak-chain zikr — shown with an "Optional" badge, never required. */
  optional?: boolean;
  /** Play / pause its recitation — pass only when the zikr has audio (`zikrHasAudio`). */
  onPlay?: (id: string) => void;
  /** Its recitation is playing now (Play shows Pause). */
  playing?: boolean;
};

const PLAY = { ios: "play.circle", android: "play_circle", web: "play_circle" } as const;
const PAUSE = { ios: "pause.circle.fill", android: "pause_circle", web: "pause_circle" } as const;

export const ZikrRow = memo(function ZikrRow({
  item,
  index,
  isFavorite,
  onPress,
  onToggleFavorite,
  onInfo,
  categoryLabel,
  completed,
  progressLabel,
  preferredFocus,
  target: targetOverride,
  optional,
  onPlay,
  playing = false,
}: ZikrRowProps) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const chevronForward = useChevronForward();
  const tv = isTV();

  const handlePress = useCallback(() => onPress(item.id), [item.id, onPress]);
  const handleToggleFavorite = useCallback(
    () => onToggleFavorite?.(item.id),
    [item.id, onToggleFavorite],
  );

  const handleInfo = useCallback(() => onInfo?.(item.id), [item.id, onInfo]);
  const handlePlay = useCallback(() => onPlay?.(item.id), [item.id, onPlay]);
  // Phone / web: the actions overlay the end of the meta line under the text (one
  // 44pt slot each, end-most first: info, favorite, play) — siblings of the row's
  // pressable, never nested in it. Keeping them off the title line leaves the
  // title and transliteration the full row width on narrow phones.
  const slotCount = (onInfo ? 1 : 0) + (onToggleFavorite ? 1 : 0) + (onPlay ? 1 : 0);
  const trailing = tv ? 0 : slotCount;
  const slotStyle = (slot: number) =>
    tv
      ? undefined
      : [
          styles.trailingButton,
          { end: Spacing.three + CHEVRON_SIZE + ROW_GAP + slot * FAVORITE_HIT },
        ];
  const infoSlot = 0;
  const favoriteSlot = onInfo ? 1 : 0;
  const playSlot = favoriteSlot + (onToggleFavorite ? 1 : 0);

  const target = targetOverride ?? zikrTarget(item);
  const statusLabel = completed
    ? (progressLabel ?? t("zikr.done"))
    : (progressLabel ?? t("zikrSession.timesLabel", { times: target }));
  const accessibilityLabel = [
    index != null ? `${index}. ${item.title}` : item.title,
    statusLabel,
    optional ? t("zikrSession.optional") : undefined,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    // The favorite toggle is rendered as a sibling overlay rather than nested
    // inside the row's Pressable — on web, nesting a <button> inside another
    // <button> is invalid HTML and triggers a DOM-nesting warning.
    //
    // TV: the star sits *beside* the row (flex sibling), not over it — a D-pad
    // focus search can't move "right" into a control inside the row's bounds.
    <View style={[styles.wrapper, tv ? styles.wrapperTv : styles.fill]}>
      <PressableScale
        haptic="light"
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        {...(tv && preferredFocus ? { hasTVPreferredFocus: true } : {})}
        style={[
          styles.row,
          tv ? styles.rowTv : styles.fill,
          { backgroundColor: colors.muted, borderColor: tokens.hairline },
        ]}
      >
        {index != null ? <ListIndexBadge index={index} completed={completed} /> : null}

        <View style={[styles.body, trailing > 0 ? styles.bodyWithActions : null]}>
          <ThemedText type="small" numberOfLines={3}>
            {item.title}
          </ThemedText>
          {item.transliteration ? (
            <ThemedText type="caption" themeColor="mutedForeground" numberOfLines={1}>
              {item.transliteration}
            </ThemedText>
          ) : null}

          {completed || progressLabel || target || optional || categoryLabel || trailing > 0 ? (
            <View
              style={[
                styles.badges,
                trailing > 0
                  ? { minHeight: META_MIN_HEIGHT, paddingEnd: trailing * FAVORITE_HIT }
                  : null,
              ]}
            >
              {completed ? (
                <Pill
                  compact
                  label={progressLabel ?? t("zikr.done")}
                  color={tokens.status.success.color}
                  background={tokens.status.success.soft}
                  icon={{ ios: "checkmark", android: "check", web: "check" }}
                  style={styles.badge}
                />
              ) : progressLabel ? (
                <Pill
                  compact
                  label={progressLabel}
                  color={colors.accent}
                  background={tokens.accentSoft}
                  style={styles.badge}
                />
              ) : target ? (
                <Pill
                  compact
                  label={target > 1 ? `×${target}` : t("zikrSession.once")}
                  color={colors.accent}
                  background={tokens.accentSoft}
                  style={styles.badge}
                />
              ) : null}

              {optional && !completed ? (
                <Pill
                  compact
                  label={t("zikrSession.optional")}
                  color={tokens.status.warning.color}
                  background={tokens.status.warning.soft}
                  style={styles.badge}
                />
              ) : null}

              {categoryLabel ? (
                <Pill
                  compact
                  label={categoryLabel}
                  color={colors.mutedForeground}
                  background={colors.card}
                  style={styles.badge}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        <SymbolView name={chevronForward} size={CHEVRON_SIZE} tintColor={colors.mutedForeground} />
      </PressableScale>

      {onInfo ? (
        <IconButton
          name={{ ios: "info.circle", android: "info", web: "info" }}
          size={FAVORITE_SIZE}
          tintColor={colors.mutedForeground}
          accessibilityLabel={`${t("zikrSession.details")}: ${item.title}`}
          haptic="selection"
          onPress={handleInfo}
          hitTarget={tv ? TvLayout.minFocusTargetDp : FAVORITE_HIT}
          background={tv ? colors.muted : undefined}
          style={slotStyle(infoSlot)}
        />
      ) : null}

      {onToggleFavorite ? (
        <IconButton
          name={
            isFavorite
              ? { ios: "bookmark.fill", android: "bookmark", web: "bookmark" }
              : { ios: "bookmark", android: "bookmark_border", web: "bookmark_border" }
          }
          size={FAVORITE_SIZE}
          tintColor={isFavorite ? colors.accent : colors.mutedForeground}
          accessibilityLabel={isFavorite ? t("zikr.removeFavorite") : t("zikr.favorite")}
          accessibilityState={{ selected: isFavorite }}
          haptic="selection"
          onPress={handleToggleFavorite}
          hitTarget={tv ? TvLayout.minFocusTargetDp : FAVORITE_HIT}
          background={tv ? colors.muted : undefined}
          style={slotStyle(favoriteSlot)}
        />
      ) : null}

      {onPlay ? (
        <IconButton
          name={playing ? PAUSE : PLAY}
          size={FAVORITE_SIZE + 2}
          tintColor={playing ? colors.accent : colors.mutedForeground}
          accessibilityLabel={
            playing
              ? t("zikr.pauseRecitation", { title: item.title })
              : t("zikr.playRecitation", { title: item.title })
          }
          accessibilityState={{ selected: playing }}
          haptic="selection"
          onPress={handlePlay}
          hitTarget={tv ? TvLayout.minFocusTargetDp : FAVORITE_HIT}
          background={tv ? colors.muted : undefined}
          style={slotStyle(playSlot)}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: "relative",
  },
  /** Equal-height cells when rows sit side by side in a multi-column grid. */
  fill: { flexGrow: 1 },
  wrapperTv: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: ROW_GAP,
    paddingHorizontal: Spacing.three,
    paddingVertical: ROW_PADDING_V,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thin,
  },
  // Horizontal padding stays put — the favorite button's absolute `end` offset
  // below is computed against it. Only height/vertical padding grow for TV.
  rowTv: {
    flex: 1,
    minWidth: 0,
    minHeight: TvLayout.minFocusTarget,
    paddingVertical: Spacing.four,
    borderRadius: Radius.lg,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
  /**
   * Pin the meta line to the row's bottom so the overlaid actions line up with it
   * even when a grid cell stretches the row taller than its content.
   */
  bodyWithActions: {
    alignSelf: "stretch",
    justifyContent: "space-between",
  },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: Spacing.one,
    marginTop: Spacing.half,
  },
  badge: {
    alignSelf: "flex-start",
  },
  trailingButton: {
    position: "absolute",
    // Centred on the meta line (the row's last line): its bottom edge sits on
    // the row's bottom padding, so the 44pt box overhangs it by half the slack.
    bottom: ROW_PADDING_V - (FAVORITE_HIT - META_MIN_HEIGHT) / 2,
  },
});
