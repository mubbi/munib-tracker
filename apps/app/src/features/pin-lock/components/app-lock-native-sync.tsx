import { useEffect } from "react";
import { AppState } from "react-native";

import { reapplySecureWindow, syncAppLockToNative } from "@/features/pin-lock/lib/app-lock-native";
import { usePinLock } from "@/features/pin-lock/providers/pin-lock-provider";

/**
 * Mirrors App Lock into native code (MOB-SEC-9 Android `FLAG_SECURE`, MOB-SEC-15
 * mark intents): once the PIN state has loaded, and whenever App Lock turns on
 * or off. "On" means the same as the privacy cover: enabled with a stored PIN.
 * Renders nothing.
 */
export function AppLockNativeSync() {
  const { isReady, isPinEnabled, hasStoredPin } = usePinLock();
  const enabled = isPinEnabled && hasStoredPin;

  useEffect(() => {
    // Before hydration the state is the "off" default — don't clear a real "on".
    if (!isReady) return;
    void syncAppLockToNative(enabled);
  }, [isReady, enabled]);

  useEffect(() => {
    if (!isReady || !enabled) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void reapplySecureWindow(true);
    });
    return () => sub.remove();
  }, [isReady, enabled]);

  return null;
}
