import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { Platform, ScrollView, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { Radius, Spacing } from "@/constants/theme";
import { type AppLockLimit, appLockLimitsFor } from "@/features/pin-lock/lib/app-lock-limits";
import { useAppSafeAreaInsets } from "@/hooks/use-app-safe-area-insets";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";

/** The App Lock disclosure lines for this device (none on web / TV). */
export function useAppLockLimits(): AppLockLimit[] {
  return appLockLimitsFor({ os: Platform.OS, tv: isTV() });
}

/**
 * "What changes with App lock": heading, one line of context, then a scannable
 * list of what this device does differently while App Lock is on. Shared by the
 * enable flow (`SetPinModal` intro step), the App Lock settings row and the
 * one-time notice, so all three say the same thing.
 */
export function AppLockLimitsList({ limits }: { limits: AppLockLimit[] }) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  return (
    <View style={styles.list}>
      <ThemedText type="small" themeColor="mutedForeground">
        {t("pinLock.limits.intro")}
      </ThemedText>
      {limits.map((limit) => {
        const text = t(limit.textKey);
        return (
          <View
            key={limit.id}
            testID={`app-lock-limit-${limit.id}`}
            style={styles.row}
            accessible
            accessibilityLabel={text}
          >
            <View
              style={[styles.icon, { backgroundColor: tokens.accentSoft }]}
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <SymbolView name={limit.icon} size={16} tintColor={colors.accent} />
            </View>
            <ThemedText type="small" style={styles.text}>
              {text}
            </ThemedText>
          </View>
        );
      })}
    </View>
  );
}

/**
 * Enable flow, first step (inside the PIN sheet, so iOS never has to stack a
 * second modal): the list, then Continue (to the PIN keypad) or Cancel (closes;
 * nothing is enabled).
 */
export function AppLockLimitsIntro({
  limits,
  onContinue,
  onCancel,
}: {
  limits: AppLockLimit[];
  onContinue: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useThemeTokens();
  const insets = useAppSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.intro,
        { paddingTop: insets.top + Spacing.four, paddingBottom: insets.bottom + Spacing.four },
      ]}
    >
      <ThemedText type="title" heading={1}>
        {t("pinLock.limits.title")}
      </ThemedText>
      <AppLockLimitsList limits={limits} />
      <View style={styles.actions}>
        <Button
          label={t("pinLock.limits.continue")}
          accessibilityHint={t("pinLock.limits.continueHint")}
          fullWidth
          onPress={onContinue}
        />
        <Button
          label={t("common.cancel")}
          accessibilityHint={t("pinLock.limits.cancelHint")}
          variant="ghost"
          fullWidth
          onPress={onCancel}
        />
      </View>
    </ScrollView>
  );
}

/** The same list in a sheet: the settings row and the one-time notice. */
export function AppLockLimitsSheet({
  visible,
  onClose,
  limits,
}: {
  visible: boolean;
  onClose: () => void;
  limits: AppLockLimit[];
}) {
  const { t } = useTranslation();
  return (
    <Sheet visible={visible} onClose={onClose} variant="bottom" title={t("pinLock.limits.title")}>
      <View style={styles.sheetBody}>
        <AppLockLimitsList limits={limits} />
        <Button label={t("pinLock.limits.gotIt")} fullWidth onPress={onClose} />
      </View>
    </Sheet>
  );
}

const ICON_SIZE = 32;

const styles = StyleSheet.create({
  list: { gap: Spacing.three },
  row: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.three },
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1 },
  intro: { gap: Spacing.four, paddingHorizontal: Spacing.four },
  actions: { gap: Spacing.two, marginTop: Spacing.two },
  sheetBody: { gap: Spacing.four },
});
