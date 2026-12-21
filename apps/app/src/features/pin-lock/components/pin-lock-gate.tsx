import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View, type ViewInstance } from "react-native";

import { ZIndex } from "@/constants/theme";
import { AppLockNativeSync } from "@/features/pin-lock/components/app-lock-native-sync";
import { PinLockScreen } from "@/features/pin-lock/components/pin-lock-screen";
import { PinPrivacyCover } from "@/features/pin-lock/components/pin-privacy-cover";
import { PinRecordProblem } from "@/features/pin-lock/components/pin-record-problem";
import { SetPinModal } from "@/features/pin-lock/components/set-pin-modal";
import { useLockoutRemainingMs } from "@/features/pin-lock/hooks/use-lockout-remaining";
import { useWebLockFocus } from "@/features/pin-lock/lib/web-lock-focus";
import { usePinLock } from "@/features/pin-lock/providers/pin-lock-provider";

function PinLockGateOverlay() {
  const { t } = useTranslation();
  const {
    isReady,
    isLocked,
    hasStoredPin,
    unlock,
    unlockWithBiometrics,
    biometricsAvailable,
    biometricUnlockLabelKey,
    unlockError,
    unlockErrorParams,
    clearUnlockError,
    isLockedOut,
    lockoutUntil,
    pinRecordProblem,
    retryPinRecord,
    resetUnreadableAppLock,
  } = usePinLock();
  const overlayRef = useRef<ViewInstance>(null);
  const visible = isReady && isLocked && hasStoredPin;
  // The 1 s countdown is this overlay's own state (not the shared context), and
  // only ticks while the lock screen is up.
  const lockoutRemainingMs = useLockoutRemainingMs(visible ? lockoutUntil : null);
  // Web: nothing behind the lock is focusable or clickable, and focus starts on
  // the keypad so the PIN can be typed straight away.
  useWebLockFocus(overlayRef, visible);

  if (!visible) return null;

  const errorMessage =
    unlockError != null
      ? unlockErrorParams != null
        ? t(unlockError, unlockErrorParams)
        : t(unlockError)
      : undefined;

  return (
    <View
      ref={overlayRef}
      style={[styles.overlay, { pointerEvents: "box-none" }]}
      accessibilityViewIsModal
      aria-modal
      role="dialog"
      aria-label={t("pinLock.title")}
    >
      {pinRecordProblem != null ? (
        <PinRecordProblem
          problem={pinRecordProblem}
          onRetry={retryPinRecord}
          onReset={resetUnreadableAppLock}
        />
      ) : (
        <PinLockScreen
          onUnlock={unlock}
          onBiometricUnlock={unlockWithBiometrics}
          biometricsAvailable={biometricsAvailable}
          biometricUnlockLabelKey={biometricUnlockLabelKey}
          errorMessage={errorMessage}
          onClearError={clearUnlockError}
          isLockedOut={isLockedOut}
          lockoutRemainingMs={lockoutRemainingMs}
        />
      )}
    </View>
  );
}

function PinSetupRequiredOverlay() {
  const { isReady, pinSetupRequired, enablePin } = usePinLock();

  if (!isReady || !pinSetupRequired) return null;

  return (
    <View style={styles.overlay}>
      <SetPinModal visible embedded onClose={() => {}} onSetPin={enablePin} />
    </View>
  );
}

/**
 * Full-screen PIN lock gate — renders above all navigation when the app is locked,
 * plus the app-switcher privacy cover while App Lock is on (MOB-SEC-9) and the
 * native App Lock mirror (Android FLAG_SECURE, mark intents — MOB-SEC-9 / 15).
 */
export function PinLockGate() {
  return (
    <>
      <PinLockGateOverlay />
      <PinSetupRequiredOverlay />
      <PinPrivacyCover />
      <AppLockNativeSync />
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: ZIndex.gate,
    elevation: 9999,
  },
});
