import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { BorderWidth, Radius, Spacing } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useTimeFormat } from "@/hooks/use-time-format";
import type { PolarMethodPreview } from "@/lib/polar-times";
import { formatMarkedPrayerTime, isValidPrayerTime, type PolarMethodKey } from "@/lib/prayer-times";
import { useSetting } from "@/lib/settings/use-setting";

/** Registry id of the polar-method setting (the list writes only through it). */
export const POLAR_METHOD_SETTING_ID = "prayer-times.polarMethod";

type PolarMethodListProps = {
  /** The day's times under each method, for the user's place (`polarMethodPreviews`). */
  previews: readonly PolarMethodPreview[];
  timeZone?: string;
};

/**
 * Each estimation method with what it gives at the user's place today, and a
 * button to use it. The choice is the registry setting, so Settings › Salah
 * times and this guide always agree.
 */
export function PolarMethodList({ previews, timeZone }: PolarMethodListProps) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const timeFormat = useTimeFormat();
  const { value: selected, setValue } = useSetting<PolarMethodKey>(POLAR_METHOD_SETTING_ID);

  return (
    <View style={styles.list}>
      {previews.map(({ method, slots }) => {
        const isSelected = method === selected;
        const name = t(`polar.method.${method}`);
        return (
          <View
            key={method}
            testID={`polar-method-${method}`}
            style={[
              styles.item,
              {
                backgroundColor: isSelected ? tokens.accentSoft : colors.muted,
                borderColor: isSelected ? tokens.accentBorder : colors.border,
              },
            ]}
          >
            <View style={styles.titleRow}>
              <ThemedText type="smallBold" heading={4} style={styles.title}>
                {name}
              </ThemedText>
              {isSelected ? <Pill label={t("polar.guide.methods.selected")} tone="accent" /> : null}
            </View>
            <ThemedText type="small" themeColor="mutedForeground">
              {t(`polar.methodDesc.${method}`)}
            </ThemedText>

            <View style={styles.times}>
              {slots.map((slot) => {
                const occurs = isValidPrayerTime(slot.date);
                const estimated = occurs && slot.estimated === true;
                const time = formatMarkedPrayerTime(slot.date, timeFormat, timeZone, estimated);
                const plain = formatMarkedPrayerTime(slot.date, timeFormat, timeZone);
                const label = t(`prayers.${slot.id}`);
                return (
                  <View
                    key={slot.id}
                    accessible
                    accessibilityRole="text"
                    accessibilityLabel={
                      occurs
                        ? t("hero.prayerItem", {
                            name: label,
                            time: estimated ? t("polar.timeEstimated", { time: plain }) : plain,
                          })
                        : t("polar.guide.methods.noTimeA11y", { name: label })
                    }
                    style={[styles.time, { borderColor: tokens.hairline }]}
                  >
                    <ThemedText type="caption" themeColor="mutedForeground">
                      {label}
                    </ThemedText>
                    <ThemedText type="smallBold">{time}</ThemedText>
                  </View>
                );
              })}
            </View>

            {isSelected ? null : (
              <Button
                label={t("polar.guide.methods.select")}
                accessibilityHint={t("polar.guide.methods.selectA11y", { method: name })}
                variant="secondary"
                size="sm"
                onPress={() => void setValue(method)}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three },
  item: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.thin,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: Spacing.two, flexWrap: "wrap" },
  title: { flexShrink: 1 },
  times: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
  time: {
    minWidth: 84,
    flexGrow: 1,
    flexBasis: 84,
    gap: Spacing.half,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.sm,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
  },
});
