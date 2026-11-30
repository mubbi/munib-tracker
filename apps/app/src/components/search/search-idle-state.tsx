import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { IconWell } from "@/components/ui/icon-well";
import { PressableScale } from "@/components/ui/pressable-scale";
import { BorderWidth, Radius, Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useChevronForward } from "@/lib/rtl";

/** A seed prompt: `key` picks the chip label (`search.suggestion.*`), `query` is searched. */
export type SearchSuggestion = { key: string; query: string };

/**
 * The empty-field state of universal search: the recite-to-find shortcut,
 * recent searches (with Clear) and suggestion chips.
 */
export function SearchIdleState({
  recent,
  suggestions,
  tv = false,
  onPick,
  onClearRecent,
  onReciteToFind,
}: {
  recent: string[];
  suggestions: readonly SearchSuggestion[];
  tv?: boolean;
  onPick: (term: string) => void;
  onClearRecent: () => void;
  /** D68: opens the on-device verse detector; omitted where it is unavailable. */
  onReciteToFind?: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useThemeTokens();
  return (
    <View style={styles.idle}>
      {onReciteToFind ? <ReciteToFindShortcut onPress={onReciteToFind} /> : null}
      {recent.length > 0 ? (
        <View style={styles.idleSection}>
          <View style={styles.idleHeader}>
            <ThemedText type="smallBold" themeColor="mutedForeground">
              {t("search.recent")}
            </ThemedText>
            <PressableScale
              accessibilityRole="button"
              onPress={onClearRecent}
              hitSlop={8}
              style={tv ? styles.clearRecentTv : undefined}
            >
              <ThemedText type="smallBold" style={{ color: colors.accentText }}>
                {t("search.clearRecent")}
              </ThemedText>
            </PressableScale>
          </View>
          <View style={styles.tagRow}>
            {recent.map((term) => (
              <TermChip key={term} label={term} icon="clock" tv={tv} onPress={() => onPick(term)} />
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.idleSection}>
        <ThemedText type="smallBold" themeColor="mutedForeground">
          {t("search.suggestions")}
        </ThemedText>
        <View style={styles.tagRow}>
          {suggestions.map((item) => (
            <TermChip
              key={item.key}
              label={t(`search.suggestion.${item.key}`)}
              tv={tv}
              onPress={() => onPick(item.query)}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

/** Opens the verse detector on its Recite tab (on-device listener, D68). */
function ReciteToFindShortcut({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const chevron = useChevronForward();
  return (
    <PressableScale
      haptic="light"
      accessibilityRole="button"
      accessibilityLabel={t("reciteToFind.shortcut.title")}
      accessibilityHint={t("reciteToFind.shortcut.subtitle")}
      onPress={onPress}
      scaleTo={0.98}
      style={[
        styles.reciteShortcut,
        { backgroundColor: tokens.accentSoft, borderColor: colors.border },
      ]}
    >
      <IconWell
        icon={{ ios: "waveform", android: "graphic_eq", web: "graphic_eq" }}
        size={18}
        well={38}
        tint={colors.accent}
        background={colors.card}
      />
      <View style={styles.reciteShortcutText}>
        <ThemedText type="smallBold">{t("reciteToFind.shortcut.title")}</ThemedText>
        <ThemedText type="caption" themeColor="mutedForeground">
          {t("reciteToFind.shortcut.subtitle")}
        </ThemedText>
      </View>
      <SymbolView name={chevron} size={14} tintColor={colors.mutedForeground} />
    </PressableScale>
  );
}

function TermChip({
  label,
  icon,
  tv = false,
  onPress,
}: {
  label: string;
  icon?: "clock";
  tv?: boolean;
  onPress: () => void;
}) {
  const { colors } = useThemeTokens();
  return (
    <PressableScale
      haptic="light"
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      scaleTo={0.95}
      style={[styles.termChip, tv ? styles.termChipTv : null, { backgroundColor: colors.muted }]}
    >
      {icon === "clock" ? (
        <SymbolView
          name={{ ios: "clock.arrow.circlepath", android: "history", web: "history" }}
          size={13}
          tintColor={colors.mutedForeground}
        />
      ) : null}
      <ThemedText type="small" themeColor="foreground">
        {label}
      </ThemedText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  clearRecentTv: {
    minHeight: TvLayout.chipMinHeight,
    justifyContent: "center",
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
  },
  idle: { gap: Spacing.five, paddingTop: Spacing.two },
  idleSection: { gap: Spacing.three },
  idleHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
  reciteShortcut: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.lg,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
  },
  reciteShortcutText: { flex: 1, minWidth: 0, gap: Spacing.half },
  termChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.oneHalf,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.twoHalf,
    borderRadius: Radius.pill,
    borderCurve: "continuous",
  },
  termChipTv: {
    minHeight: TvLayout.chipMinHeight,
    paddingHorizontal: Spacing.four,
  },
});
