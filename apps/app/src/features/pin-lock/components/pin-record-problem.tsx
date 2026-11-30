import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Radius, Spacing } from "@/constants/theme";
import { useAppSafeAreaInsets } from "@/hooks/use-app-safe-area-insets";
import { useThemeTokens } from "@/hooks/use-theme-tokens";

/**
 * Web lock screen when the stored PIN record can't be opened. Fails closed: the
 * app stays locked.
 * - `unavailable` (can't be checked right now): "Try again".
 * - `unreadable` (this browser lost its key for good): the only way on is
 *   "Reset App lock", which erases this browser's Munib Tracker data (the
 *   private stores sealed with the same key are unreadable too) after an
 *   explicit second confirmation.
 */
export function PinRecordProblem({
  problem,
  onRetry,
  onReset,
}: {
  problem: "unreadable" | "unavailable";
  onRetry: () => Promise<void>;
  onReset: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const insets = useAppSafeAreaInsets();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = async (task: () => Promise<boolean | undefined>) => {
    setBusy(true);
    setFailed(false);
    const ok = await task();
    setBusy(false);
    if (ok === false) setFailed(true);
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.body,
        { paddingTop: insets.top + Spacing.six, paddingBottom: insets.bottom + Spacing.four },
      ]}
    >
      <View
        style={[styles.badge, { backgroundColor: tokens.accentSoft }]}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <SymbolView
          name={{ ios: "lock.trianglebadge.exclamationmark", android: "lock", web: "lock" }}
          size={28}
          tintColor={colors.accent}
        />
      </View>
      <ThemedText type="title" heading={1} style={styles.center}>
        {t("pinLock.record.title")}
      </ThemedText>
      <ThemedText type="small" themeColor="mutedForeground" style={styles.center}>
        {problem === "unreadable"
          ? t("pinLock.record.unreadable")
          : t("pinLock.record.unavailable")}
      </ThemedText>

      {failed ? <Callout tone="danger">{t("uiFeedback.actionFailed")}</Callout> : null}

      {problem === "unavailable" ? (
        <Button
          label={t("pinLock.record.retry")}
          fullWidth
          loading={busy}
          disabled={busy}
          onPress={() =>
            void run(async () => {
              await onRetry();
              return undefined;
            })
          }
        />
      ) : confirming ? (
        <View style={styles.actions}>
          <Callout tone="warning">{t("pinLock.record.resetConfirm")}</Callout>
          <Button
            label={t("pinLock.record.resetConfirmCta")}
            variant="destructive"
            fullWidth
            loading={busy}
            disabled={busy}
            onPress={() => void run(onReset)}
          />
          <Button
            label={t("common.cancel")}
            variant="ghost"
            fullWidth
            disabled={busy}
            onPress={() => setConfirming(false)}
          />
        </View>
      ) : (
        <Button
          label={t("pinLock.record.reset")}
          accessibilityHint={t("pinLock.record.resetHint")}
          fullWidth
          onPress={() => setConfirming(true)}
        />
      )}
    </ScrollView>
  );
}

const BADGE = 64;

const styles = StyleSheet.create({
  body: { gap: Spacing.four, paddingHorizontal: Spacing.four, alignItems: "stretch" },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: Radius.xl,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  center: { textAlign: "center" },
  actions: { gap: Spacing.two },
});
