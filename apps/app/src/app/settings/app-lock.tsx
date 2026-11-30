import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import { BiometricUnlockRow } from "@/components/settings/editors/link-rows";
import { SettingsRow, SettingsRowGroup } from "@/components/settings/settings-rows";
import { SettingsDetailScreen } from "@/components/settings/settings-screen";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { SectionHeader } from "@/components/ui/section-header";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Stagger } from "@/components/ui/stagger";
import { Radius, Spacing } from "@/constants/theme";
import {
  AppLockLimitsSheet,
  useAppLockLimits,
} from "@/features/pin-lock/components/app-lock-limits";
import { SetPinModal } from "@/features/pin-lock/components/set-pin-modal";
import { VerifyPinModal } from "@/features/pin-lock/components/verify-pin-modal";
import type { AppLockLimit } from "@/features/pin-lock/lib/app-lock-limits";
import {
  hasSeenAppLockLimitsNotice,
  markAppLockLimitsNoticeSeen,
} from "@/features/pin-lock/lib/app-lock-limits-notice";
import { LOCK_TIMEOUT_OPTIONS, usePinLock } from "@/features/pin-lock/providers/pin-lock-provider";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { attempt } from "@/lib/attempt";
import { triggerHaptic } from "@/lib/haptics";
import { isExpoGo } from "@/lib/notifications/platform";
import { isTV } from "@/lib/platform/is-tv";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { useToast } from "@/providers/toast-provider";

/** Short segment labels; the full phrase stays the accessible name. */
const TIMEOUT_SHORT_LABEL: Record<number, string> = {
  0: "pinLock.immediately",
  60000: "pinLock.after1MinShort",
  300000: "pinLock.after5MinShort",
};

export default function AppLockScreen() {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const toast = useToast();
  const {
    isReady,
    isPinEnabled,
    hasStoredPin,
    enablePin,
    disablePin,
    setPin,
    unlock,
    lockTimeoutMs,
    setLockTimeoutMs,
    biometricsAvailable,
    isSupported,
    webSessionOnly,
  } = usePinLock();

  const [showSetPinModal, setShowSetPinModal] = useState(false);
  const [showVerifyPinModal, setShowVerifyPinModal] = useState(false);
  const [verifyPinPurpose, setVerifyPinPurpose] = useState<"disable" | "change" | null>(null);
  const [pendingChangePin, setPendingChangePin] = useState<string | null>(null);
  // What App Lock changes on this device: the enable flow's first step (captured
  // when the flow opens, so it stays put while the PIN is saved), the settings
  // row and the one-time notice all show this same list.
  const limits = useAppLockLimits();
  const [enableIntro, setEnableIntro] = useState<AppLockLimit[] | null>(null);
  const [showLimits, setShowLimits] = useState(false);
  /** Read the list in the enable flow during this visit: no one-time notice on top. */
  const passedIntroRef = useRef(false);
  const appLockOn = isReady && isPinEnabled && hasStoredPin;
  const hasLimits = limits.length > 0;

  // One-time notice for people who turned App Lock on before this disclosure
  // existed: shown once, the next time they open this screen. Dismissing it, or
  // passing the enable flow's intro, stores a device-level flag.
  useEffect(() => {
    if (!appLockOn || !hasLimits) return;
    let alive = true;
    void hasSeenAppLockLimitsNotice().then((seen) => {
      if (alive && !seen && !passedIntroRef.current) setShowLimits(true);
    });
    return () => {
      alive = false;
    };
  }, [appLockOn, hasLimits]);

  const closeLimits = () => {
    setShowLimits(false);
    void markAppLockLimitsNoticeSeen();
  };

  const expoGo = isExpoGo();
  const isNative = Platform.OS === "ios" || Platform.OS === "android";
  const isWeb = Platform.OS === "web";

  // TV has no PIN pad (the route bounces to Privacy). Web needs WebCrypto: the
  // PIN record is sealed with the browser's device key. A private window
  // (`webSessionOnly`) keeps the screen but explains why App Lock is off there.
  if (isTV() || (!isNative && !isWeb) || (isWeb && !isSupported && !webSessionOnly)) {
    return (
      <SettingsDetailScreen
        parent="privacy"
        path="/settings/app-lock"
        title={t("pinLock.title")}
        available={false}
      />
    );
  }

  const openEnablePinModal = () => {
    triggerHaptic("selection");
    setPendingChangePin(null);
    setEnableIntro(limits);
    setShowSetPinModal(true);
  };

  const openVerify = (purpose: "disable" | "change") => {
    if (purpose === "change") setPendingChangePin(null);
    setVerifyPinPurpose(purpose);
    setShowVerifyPinModal(true);
  };

  const timeoutOptions = LOCK_TIMEOUT_OPTIONS.map((opt) => ({
    id: String(opt.value),
    label: t(TIMEOUT_SHORT_LABEL[opt.value] ?? opt.labelKey),
    accessibilityLabel: t(opt.labelKey),
  }));

  return (
    <SettingsDetailScreen
      parent="privacy"
      path="/settings/app-lock"
      title={t("pinLock.title")}
      subtitle={t("pinLock.settingsSubtitle")}
    >
      <Stagger>
        {expoGo ? (
          <Callout tone="info" title={t("pinLock.expoGoTitle")}>
            {t("pinLock.expoGoHint")}
          </Callout>
        ) : null}
        {webSessionOnly ? (
          // Private window: the device key lives only for this page, so a PIN set
          // now couldn't be checked after a reload. Not offered instead of a trap.
          <Callout tone="info" title={t("pinLock.webPrivateTitle")}>
            {t("pinLock.webPrivateHint")}
          </Callout>
        ) : null}

        <Card>
          <SectionHeader
            title={t("pinLock.title")}
            icon={{ ios: "lock.fill", android: "lock", web: "lock" }}
          />

          {!isPinEnabled ? (
            <View style={styles.hero}>
              <View
                style={[styles.heroIcon, { backgroundColor: tokens.accentSoft }]}
                accessible={false}
                importantForAccessibility="no-hide-descendants"
              >
                <SymbolView
                  name={{ ios: "lock.shield.fill", android: "shield", web: "shield" }}
                  size={28}
                  tintColor={colors.accent}
                />
              </View>
              <ThemedText type="small" style={styles.heroTitle}>
                {t("pinLock.enablePin")}
              </ThemedText>
              <ThemedText type="caption" themeColor="mutedForeground" style={styles.heroDesc}>
                {t("pinLock.enablePinDesc")}
              </ThemedText>
              <View style={styles.featureChips}>
                <Pill tone="accent" label={t("pinLock.heroFeaturePin")} />
                {biometricsAvailable ? (
                  <Pill tone="accent" label={t("pinLock.heroFeatureBiometric")} />
                ) : null}
                <Pill tone="accent" label={t("pinLock.heroFeatureAutoLock")} />
              </View>
              {!expoGo && isSupported ? (
                <Button
                  label={t("pinLock.enablePin")}
                  icon={{ ios: "lock.fill", android: "lock", web: "lock" }}
                  fullWidth
                  onPress={openEnablePinModal}
                />
              ) : null}
              {hasLimits ? (
                <Button
                  label={t("pinLock.limits.rowTitle")}
                  variant="ghost"
                  fullWidth
                  onPress={() => setShowLimits(true)}
                />
              ) : null}
            </View>
          ) : (
            <View style={styles.enabledSection}>
              <Pill
                tone="success"
                icon={{
                  ios: "checkmark.shield.fill",
                  android: "verified_user",
                  web: "verified_user",
                }}
                label={t("pinLock.statusProtected")}
                style={styles.status}
              />

              <SettingsRowGroup>
                <SettingsRow
                  icon={{ ios: "key.fill", android: "vpn_key", web: "vpn_key" }}
                  title={t("pinLock.changePin")}
                  onPress={() => openVerify("change")}
                />
                <BiometricUnlockRow />
                {hasLimits ? (
                  <SettingsRow
                    icon={{ ios: "info.circle.fill", android: "info", web: "info" }}
                    title={t("pinLock.limits.rowTitle")}
                    subtitle={t("pinLock.limits.rowSubtitle")}
                    onPress={() => setShowLimits(true)}
                  />
                ) : null}
              </SettingsRowGroup>

              <View style={styles.timeoutSection}>
                <ThemedText type="small">{t("pinLock.lockTimeout")}</ThemedText>
                <SegmentedControl
                  accessibilityLabel={t("pinLock.lockTimeout")}
                  options={timeoutOptions}
                  value={String(lockTimeoutMs)}
                  onChange={(id) => setLockTimeoutMs(Number(id))}
                />
              </View>

              <SettingsRow
                icon={{ ios: "lock.open.fill", android: "lock_open", web: "lock_open" }}
                title={t("pinLock.turnOff")}
                subtitle={t("pinLock.turnOffHint")}
                showChevron={false}
                titleColor={tokens.status.danger.text}
                onPress={() => openVerify("disable")}
              />
            </View>
          )}
        </Card>

        <ThemedText type="caption" themeColor="mutedForeground" style={styles.footer}>
          {t("pinLock.footer")}
        </ThemedText>
      </Stagger>

      <SetPinModal
        visible={showSetPinModal}
        limitsIntro={enableIntro ?? undefined}
        onLimitsContinue={() => {
          passedIntroRef.current = true;
          void markAppLockLimitsNoticeSeen();
        }}
        onClose={() => {
          setShowSetPinModal(false);
          setPendingChangePin(null);
          setEnableIntro(null);
        }}
        onSetPin={async (pin) => {
          // `attempt()` instead of try/catch keeps this screen compilable by the React Compiler.
          const result = await attempt(async () => {
            if (isPinEnabled && pendingChangePin !== null) {
              const ok = await setPin(pendingChangePin, pin);
              if (ok) {
                setShowSetPinModal(false);
                setPendingChangePin(null);
                toast.success(t("pinLock.toastChanged"));
              }
              return ok;
            }
            const ok = await enablePin(pin);
            if (ok) {
              setShowSetPinModal(false);
              setPendingChangePin(null);
              setEnableIntro(null);
              toast.success(t("pinLock.toastEnabled"));
            }
            return ok;
          });
          return result.ok ? result.value : false;
        }}
      />

      <AppLockLimitsSheet visible={showLimits} onClose={closeLimits} limits={limits} />

      <VerifyPinModal
        visible={showVerifyPinModal}
        onClose={() => {
          setShowVerifyPinModal(false);
          setVerifyPinPurpose(null);
        }}
        title={verifyPinPurpose === "disable" ? t("pinLock.turnOff") : t("pinLock.enterPin")}
        subtitle={
          verifyPinPurpose === "change"
            ? t("pinLock.changePinVerifySubtitle")
            : t("pinLock.enterPinSubtitle")
        }
        onVerify={async (pin) => {
          if (verifyPinPurpose === "disable") {
            const ok = await disablePin(pin);
            if (ok) {
              setShowVerifyPinModal(false);
              setVerifyPinPurpose(null);
              setPendingChangePin(null);
              toast.success(t("pinLock.toastDisabled"));
            }
            return ok;
          }
          if (verifyPinPurpose === "change") {
            const ok = await unlock(pin);
            if (!ok) return false;
            setPendingChangePin(pin);
            setShowVerifyPinModal(false);
            setVerifyPinPurpose(null);
            setShowSetPinModal(true);
            return true;
          }
          return false;
        }}
      />
    </SettingsDetailScreen>
  );
}

const styles = StyleSheet.create({
  hero: {
    alignItems: "center",
    gap: Spacing.two,
    marginTop: Spacing.three,
  },
  heroIcon: {
    width: 56,
    height: 56,
    borderRadius: Radius.lg,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: Spacing.two,
  },
  heroTitle: {
    textAlign: "center",
  },
  heroDesc: {
    textAlign: "center",
  },
  featureChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: Spacing.two,
    marginTop: Spacing.two,
    marginBottom: Spacing.three,
  },
  enabledSection: {
    gap: Spacing.three,
    marginTop: Spacing.three,
  },
  status: {
    alignSelf: "flex-start",
  },
  timeoutSection: {
    gap: Spacing.two,
  },
  footer: {
    textAlign: "center",
  },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/settings/app-lock");
