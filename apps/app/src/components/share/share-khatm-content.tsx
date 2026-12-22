import { SymbolView } from "expo-symbols";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { BorderWidth, Radius, Spacing } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";

type ShareKhatmContentProps = {
  title: string;
  circleName: string;
  intentionLine?: string;
  /** Progress from 0 to 1. */
  fraction: number;
  progressLabel: string;
  statusLine?: string;
};

const BAR_HEIGHT = 10;

/**
 * Group khatm progress for the branded share snapshot. The bar is static (no spring):
 * the snapshot is captured right after mount, so an animated fill would come out empty.
 */
export function ShareKhatmContent({
  title,
  circleName,
  intentionLine,
  fraction,
  progressLabel,
  statusLine,
}: ShareKhatmContentProps) {
  const { colors, tokens } = useThemeTokens();
  const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 100);

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[styles.badge, { backgroundColor: tokens.status.info.soft }]}>
        <SymbolView
          name={{ ios: "book.fill", android: "menu_book", web: "menu_book" }}
          size={28}
          tintColor={tokens.status.info.color}
        />
      </View>
      <ThemedText type="subtitle" style={styles.center}>
        {title}
      </ThemedText>
      <ThemedText type="small" themeColor="mutedForeground" style={styles.center}>
        {circleName}
      </ThemedText>
      {intentionLine ? (
        <ThemedText type="small" themeColor="mutedForeground" style={styles.center}>
          {intentionLine}
        </ThemedText>
      ) : null}
      <View style={[styles.track, { backgroundColor: tokens.track }]} testID="share-khatm-bar">
        <View style={[styles.fill, { width: `${pct}%`, backgroundColor: colors.accent }]} />
      </View>
      <ThemedText type="smallBold" style={styles.center}>
        {progressLabel}
      </ThemedText>
      {statusLine ? (
        <ThemedText type="caption" themeColor="mutedForeground" style={styles.center}>
          {statusLine}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: "center",
    borderRadius: Radius.lg,
    borderWidth: BorderWidth.hairline,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  badge: {
    width: 56,
    height: 56,
    borderRadius: Radius.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center" },
  track: {
    alignSelf: "stretch",
    height: BAR_HEIGHT,
    borderRadius: BAR_HEIGHT,
    overflow: "hidden",
    marginTop: Spacing.one,
  },
  fill: { height: BAR_HEIGHT, borderRadius: BAR_HEIGHT },
});
