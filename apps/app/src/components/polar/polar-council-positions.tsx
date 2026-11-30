import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";

import { rulingCompareFitsColumns } from "@/components/fiqh/ruling-compare";
import { ThemedText } from "@/components/themed-text";
import { TvReadableBlock } from "@/components/ui/tv-readable-block";
import { BorderWidth, Radius, Spacing } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";

/**
 * The contemporary bodies whose resolutions the guide presents. Each entry's
 * title carries the citation (body, decision, session, year) and its summary
 * states only what the resolution says — every line is traced in
 * `docs/proofs/polar-salah-times.md` §4.
 */
export const POLAR_COUNCIL_IDS = ["mwl1406", "mwl1402", "saudi61", "ecfr"] as const;

export type PolarCouncilId = (typeof POLAR_COUNCIL_IDS)[number];

/**
 * Council positions side by side — the same cell look and the same
 * columns-or-rows rule as `<RulingCompare>`, so the four schools above and the
 * councils here read as one comparison.
 */
export function PolarCouncilPositions() {
  const { t } = useTranslation();
  const { colors } = useThemeTokens();
  const [gridWidth, setGridWidth] = useState<number | null>(null);
  // Two per row once each cell has room; stacked on phones.
  const columns = gridWidth != null && rulingCompareFitsColumns(gridWidth, 2);
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    setGridWidth((prev) => (prev === next ? prev : next));
  };

  return (
    <View
      onLayout={onLayout}
      style={[styles.grid, columns ? styles.gridColumns : null]}
      testID="polar-councils"
    >
      {POLAR_COUNCIL_IDS.map((id) => {
        const title = t(`polar.guide.councils.${id}.title`);
        const body = t(`polar.guide.councils.${id}.body`);
        return (
          <View
            key={id}
            testID={`polar-council-${id}`}
            style={[
              styles.cell,
              columns ? styles.cellColumn : null,
              { backgroundColor: colors.muted, borderColor: colors.border },
            ]}
          >
            <TvReadableBlock accessibilityLabel={`${title}. ${body}`}>
              <View style={styles.text}>
                <ThemedText type="label">{title}</ThemedText>
                <ThemedText type="small" themeColor="mutedForeground">
                  {body}
                </ThemedText>
              </View>
            </TvReadableBlock>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: Spacing.two },
  gridColumns: { flexDirection: "row", flexWrap: "wrap", alignItems: "stretch" },
  cell: {
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thin,
  },
  // Two columns: each cell takes half the row less half the gap.
  cellColumn: { flexGrow: 1, flexBasis: "45%" },
  text: { gap: Spacing.one },
});
