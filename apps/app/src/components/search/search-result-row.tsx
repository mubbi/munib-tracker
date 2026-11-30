import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { IconWell } from "@/components/ui/icon-well";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Radius, Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import type { AppIcon } from "@/lib/names-of-allah-ui";
import { compactArabicTextStyle } from "@/lib/reading-typography";
import type { SearchCategory, SearchResult } from "@/lib/search";
import { highlightSegments } from "@/lib/search-highlight";
import { getZikrById } from "@/lib/zikr";
import { zikrListRowProgress } from "@/lib/zikr-list-progress";
import { useZikrCounts } from "@/stores/tracker-store";

/** Icon well colours for one result category. */
export type CategoryVisual = {
  icon: AppIcon;
  tint: string;
  soft: string;
};

/**
 * One universal-search hit: icon, highlighted title / subtitle, Arabic line and
 * a badge — for zikr, today's progress (a done zikr reads "Done").
 */
export function SearchResultRow({
  result,
  query,
  visual,
  category,
  tv = false,
  onPress,
}: {
  result: SearchResult;
  /** The query the results were found with (highlighted in the row). */
  query: string;
  visual: CategoryVisual;
  category?: SearchCategory;
  tv?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const zikrCounts = useZikrCounts();
  const zikrItem =
    result.category === "zikr" && result.params?.id ? getZikrById(result.params.id) : undefined;
  const zikrProgress = zikrItem ? zikrListRowProgress(zikrItem, zikrCounts) : null;
  const statusLabel = zikrProgress
    ? zikrProgress.completed
      ? (zikrProgress.progressLabel ?? t("zikr.done"))
      : zikrProgress.progressLabel
    : undefined;
  const badgeLabel = statusLabel ?? result.badge;
  const badgeCompleted = Boolean(zikrProgress?.completed);
  const accessibilityHint =
    tv && (category === "quran" || category === "hadith")
      ? t(`search.suggestion.${category}Tv`)
      : undefined;
  return (
    <PressableScale
      haptic="light"
      accessibilityRole="button"
      accessibilityLabel={statusLabel ? `${result.title}, ${statusLabel}` : result.title}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={[
        styles.row,
        tv ? { minHeight: TvLayout.minFocusTarget } : null,
        { backgroundColor: colors.muted },
      ]}
    >
      <IconWell
        icon={visual.icon}
        size={16}
        well={38}
        tint={visual.tint}
        background={visual.soft}
      />
      <View style={styles.rowBody}>
        <View style={styles.rowTitleLine}>
          <Highlight
            text={result.title}
            query={query}
            type="small"
            numberOfLines={2}
            style={styles.rowTitle}
          />
          {badgeLabel ? (
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: badgeCompleted ? tokens.status.success.soft : colors.card,
                },
              ]}
            >
              <ThemedText
                type="caption"
                themeColor={badgeCompleted ? undefined : "mutedForeground"}
                numberOfLines={1}
                style={badgeCompleted ? { color: tokens.status.success.onSoft } : undefined}
              >
                {badgeLabel}
              </ThemedText>
            </View>
          ) : null}
        </View>
        {result.arabic ? (
          <ThemedText
            type="arabic"
            accessibilityLanguage="ar"
            themeColor="mutedForeground"
            numberOfLines={1}
            style={compactArabicTextStyle()}
          >
            {result.arabic}
          </ThemedText>
        ) : null}
        {result.subtitle ? (
          <Highlight
            text={result.subtitle}
            query={query}
            type="caption"
            themeColor="mutedForeground"
            numberOfLines={1}
          />
        ) : null}
      </View>
    </PressableScale>
  );
}

/** Bolds/accents the query words where they literally occur in `text`. */
function Highlight({
  text,
  query,
  ...textProps
}: {
  text: string;
  query: string;
} & ComponentProps<typeof ThemedText>) {
  const { colors } = useThemeTokens();
  const segments = highlightSegments(text, query);
  return (
    <ThemedText {...textProps}>
      {segments.map((part, i) =>
        part.match ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: static split, index is stable
          <ThemedText weight="bold" key={i} style={{ color: colors.accentText }}>
            {part.text}
          </ThemedText>
        ) : (
          part.text
        ),
      )}
    </ThemedText>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
  },
  rowBody: { flex: 1, gap: Spacing.half },
  rowTitleLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  rowTitle: { flex: 1 },
  badge: {
    maxWidth: 132,
    paddingHorizontal: Spacing.two,
    paddingVertical: 1,
    borderRadius: Radius.sm,
    borderCurve: "continuous",
  },
});
