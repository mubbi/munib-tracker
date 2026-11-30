import { SymbolView } from "expo-symbols";
import { useEffect, useState } from "react";
import { AppState, type AppStateStatus, StyleSheet, View } from "react-native";

import { ZIndex } from "@/constants/theme";
import { shouldShowPrivacyCover } from "@/features/pin-lock/lib/pin-lock-app-state";
import { usePinLock } from "@/features/pin-lock/providers/pin-lock-provider";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";

/**
 * MOB-SEC-9: with App Lock on, an opaque cover hides the UI while the app is
 * `inactive` / `background`, so the iOS app-switcher snapshot (taken after
 * `inactive`) shows no vault, journal or excused-day screen. JS only: it sits in
 * the root view, so a native `Modal` that is open on top stays visible, and
 * Android recents (captured before JS can react) are covered by `FLAG_SECURE`
 * (`AppLockNativeSync`, native, untested on device). PIN timing is untouched — this only
 * draws; `pin-lock-provider` still decides when to lock.
 *
 * Web: react-native-web's AppState follows the Page Visibility API, so the cover
 * is up while the tab is hidden — where a browser captures a tab-switcher
 * thumbnail on hide, it shows the cover rather than the page.
 */
export function PinPrivacyCover() {
  const { isReady, isPinEnabled, hasStoredPin } = usePinLock();
  const enabled = !isTV() && isReady && isPinEnabled && hasStoredPin;
  const [appState, setAppState] = useState<AppStateStatus | null>(
    () => (AppState.currentState as AppStateStatus | null) ?? "active",
  );

  useEffect(() => {
    if (!enabled) return;
    setAppState((AppState.currentState as AppStateStatus | null) ?? "active");
    const sub = AppState.addEventListener("change", setAppState);
    return () => sub.remove();
  }, [enabled]);

  if (!enabled || !shouldShowPrivacyCover(appState)) return null;
  return <PrivacyCoverView />;
}

function PrivacyCoverView() {
  const { colors, tokens } = useThemeTokens();
  return (
    <View
      testID="pin-privacy-cover"
      style={[styles.cover, { backgroundColor: colors.background, pointerEvents: "none" }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.badge, { backgroundColor: tokens.accentSoft }]}>
        <SymbolView
          name={{ ios: "lock.fill", android: "lock", web: "lock" }}
          size={28}
          tintColor={colors.accent}
        />
      </View>
    </View>
  );
}

const BADGE_SIZE = 64;

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    // Above the unlock screen too: the snapshot shows neither the app nor the keypad.
    zIndex: ZIndex.gate + 1,
    elevation: 10000,
  },
  badge: {
    width: BADGE_SIZE,
    height: BADGE_SIZE,
    borderRadius: BADGE_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
