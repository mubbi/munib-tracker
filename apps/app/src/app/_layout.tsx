import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { lazy, Suspense, useEffect, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import "@/global.css";
import { setAppVersionInfo } from "@munib-tracker/api-client";
import { AnimatedSplashOverlay } from "@/components/animated-icon";
import { AppIconHost } from "@/components/app-icon/app-icon-host";
import { DeferredInviteHost } from "@/components/app-links/deferred-invite-host";
import { AppStack } from "@/components/app-stack";
import { AppVersionGate } from "@/components/app-update/app-version-gate";
import { MiniPlayerErrorBoundary } from "@/components/audio/mini-player-error-boundary";
import { LocalDataHandoffHost } from "@/components/auth/local-data-handoff-host";
import { CirclesHost } from "@/components/circles/circles-host";
import { ContentReportProvider } from "@/components/content-report/content-report-provider";
import { ErrorFallback } from "@/components/error-boundary";
import { ExternalCommandProcessor } from "@/components/external-command-processor";
import { FocusLockHost } from "@/components/focus-lock/focus-lock-host";
import { IdleMount } from "@/components/idle-mount";
import { LocalePathBootstrap } from "@/components/locale-path-bootstrap";
import { LockAwareToastHost } from "@/components/lock-aware-toast-host";
import { WebPwaBootstrap } from "@/components/pwa/web-pwa-bootstrap";
import { RemoteConfigHost } from "@/components/remote-config/remote-config-host";
import { RtlLayoutBootstrap } from "@/components/rtl-layout-bootstrap";
import { TvRemoteBridge } from "@/components/tv/tv-remote-bridge";
import { WebKeyboardShortcuts } from "@/components/web/web-keyboard-shortcuts";
import { WebNavigationFocusManager } from "@/components/web-navigation-focus";
import { PinLockGate, PinLockProvider } from "@/features/pin-lock";
import { ReviewDeepLinkBridge } from "@/features/reviews/components/ReviewDeepLinkBridge";
import { ReviewPromptProvider } from "@/features/reviews/context/ReviewPromptContext";
import { MiniPlayerInsetProvider } from "@/hooks/use-content-bottom-inset";
import { resolveAppVersionPlatform } from "@/lib/app/resolve-app-platform";
import { resolveAppVersion } from "@/lib/app/resolve-app-version";
import { attempt } from "@/lib/attempt";
import { isTV } from "@/lib/platform/is-tv";
import { DEFAULT_ARABIC_FONT_ID } from "@/lib/reading-typography";
import { Sentry } from "@/lib/sentry";
import { AppApiProvider } from "@/providers/api-provider";
import { AppProviders } from "@/providers/app-providers";
import { AppVersionProvider } from "@/providers/app-version-provider";
import { useAudioPlayerContext } from "@/providers/audio-player-context";
import { AudioPlayerProvider } from "@/providers/audio-player-provider";
import { AuthProvider } from "@/providers/auth-provider";
import { BlurTargetProvider } from "@/providers/blur-target-provider";
import { InAppNotificationsProvider } from "@/providers/in-app-notifications-provider";
import { NotificationProvider } from "@/providers/notification-provider";
import { MunibThemeProvider } from "@/providers/theme-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { WebLayoutDirectionBridge } from "@/providers/web-layout-direction";
import { preferencesStore } from "@/stores/preferences-store";

const MiniPlayer = lazy(() =>
  import("@/components/audio/mini-player").then((mod) => ({ default: mod.MiniPlayer })),
);
/**
 * Background helpers mounted above every screen: a chunk that fails to load
 * (offline web, cold cache) renders nothing instead of throwing into the root
 * error boundary and replacing the whole app.
 */
const renderNothing = () => null;
const ShareQrWarmup = lazy(() =>
  import("@/components/share/share-qr-warmup")
    .then((mod) => ({ default: mod.ShareQrWarmup }))
    .catch(() => ({ default: renderNothing })),
);
const WebReminderAdhanBridge = lazy(() =>
  import("@/components/notifications/web-reminder-adhan-bridge")
    .then((mod) => ({ default: mod.WebReminderAdhanBridge }))
    .catch(() => ({ default: renderNothing })),
);

/**
 * Phone/web: idle-mount the mini-player after first paint.
 * TV: wait until a track is queued — the ~2900-module player chunk OOMs ~1GB Leanback AVDs
 * when loaded alongside home-below-fold on cold start.
 */
function DeferredMiniPlayer() {
  const tv = isTV();
  const { current, stop } = useAudioPlayerContext();
  const [armed, setArmed] = useState(!tv);

  useEffect(() => {
    if (!tv || !current) return;
    setArmed(true);
  }, [tv, current]);

  if (!armed) return null;

  return (
    <IdleMount>
      {/* A player crash hides the player (and stops playback) — never the whole app. */}
      <MiniPlayerErrorBoundary resetKey={current?.id ?? null} onError={stop}>
        <Suspense fallback={null}>
          <MiniPlayer />
        </Suspense>
      </MiniPlayerErrorBoundary>
    </IdleMount>
  );
}
setAppVersionInfo(resolveAppVersion(), resolveAppVersionPlatform());

SplashScreen.preventAutoHideAsync();

/**
 * Optional scripture/UI typefaces — loaded after prefs hydrate so splash / intro
 * are not gated on unused TTFs. Arabic picker faces load from Settings → Fonts;
 * Bengali / Devanagari OFL faces warm only for `bn` / `hi`.
 *
 * Do not block the root tree on `useFonts` — on Android TV / slow emulators an
 * empty `useFonts({})` can leave `ready=false` indefinitely, which stuck the
 * native splash forever (Dev Client gear visible, no intro).
 */
/**
 * Loads the reading faces the current prefs need. Module-level (not inside the
 * hook) so the dynamic `import()`s don't stop the React Compiler compiling it.
 */
async function loadReadingFontFiles(
  prefs: ReturnType<typeof preferencesStore.getState>["prefs"],
  isCancelled: () => boolean,
): Promise<void> {
  const Font = await import("expo-font");
  if (isCancelled()) return;
  const locales = [prefs.locale, prefs.translationLocale];
  const files: Record<string, unknown> = {};
  if (locales.includes("bn")) {
    const { BENGALI_FONT_FILES } = await import("@/lib/bengali-fonts");
    Object.assign(files, BENGALI_FONT_FILES);
  }
  if (locales.includes("hi")) {
    const { DEVANAGARI_FONT_FILES } = await import("@/lib/devanagari-fonts");
    Object.assign(files, DEVANAGARI_FONT_FILES);
  }
  // Dynamic import keeps all Arabic TTFs out of the root layout graph until needed.
  const family = prefs.fontPrefs.arabic.family;
  if (family && family !== DEFAULT_ARABIC_FONT_ID) {
    const { ARABIC_FONT_FILES } = await import("@/lib/arabic-font-files");
    if (family in ARABIC_FONT_FILES) {
      files[family] = ARABIC_FONT_FILES[family as keyof typeof ARABIC_FONT_FILES];
    }
  }
  if (Object.keys(files).length === 0) return;
  await Font.loadAsync(files as Parameters<typeof Font.loadAsync>[0]);
}

function useDeferredReadingFonts() {
  useFonts({});

  useEffect(() => {
    let cancelled = false;
    let lastKey = "";

    const loadForCurrentPrefs = async () => {
      if (cancelled || !preferencesStore.getState().isReady) return;
      const prefs = preferencesStore.getState().prefs;
      const key = `${prefs.locale}:${prefs.translationLocale}:${prefs.fontPrefs.arabic.family}`;
      if (key === lastKey) return;
      lastKey = key;
      const result = await attempt(() => loadReadingFontFiles(prefs, () => cancelled));
      if (!result.ok) {
        lastKey = "";
        console.error("[RootLayout] Deferred font load failed", result.error);
      }
    };

    void loadForCurrentPrefs();
    const unsubscribe = preferencesStore.subscribe(() => {
      void loadForCurrentPrefs();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);
}

function RootLayout() {
  useDeferredReadingFonts();

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <AppApiProvider>
          <MunibThemeProvider>
            <WebLayoutDirectionBridge>
              {/*
                Last resort for fatal render / global JS errors only. Unhandled promise
                rejections (e.g. an API call failing offline) are still reported to Sentry
                by its default handlers, but must never replace the whole app — features
                show an inline RetryCard and screens have ScreenErrorBoundary.
              */}
              <Sentry.GlobalErrorBoundary
                fallback={({ resetError }) => <ErrorFallback onReset={resetError} />}
              >
                <AppProviders>
                  <AuthProvider>
                    <AppVersionProvider>
                      <PinLockProvider>
                        <ToastProvider>
                          <ExternalCommandProcessor />
                          <ReviewPromptProvider>
                            <ReviewDeepLinkBridge />
                            <ContentReportProvider>
                              <InAppNotificationsProvider>
                                <NotificationProvider>
                                  <AudioPlayerProvider>
                                    {Platform.OS === "web" ? (
                                      <IdleMount>
                                        <Suspense fallback={null}>
                                          <WebReminderAdhanBridge />
                                          <ShareQrWarmup />
                                        </Suspense>
                                      </IdleMount>
                                    ) : null}
                                    <MiniPlayerInsetProvider>
                                      <AppVersionGate>
                                        <BlurTargetProvider
                                          overlays={
                                            <>
                                              <WebNavigationFocusManager />
                                              <WebKeyboardShortcuts />
                                              <LocalePathBootstrap />
                                              <RtlLayoutBootstrap />
                                              <WebPwaBootstrap />
                                              {/* Toasts sit BELOW the PIN lock (G-92) and
                                        unmount while it is up. Outside
                                        BlurTargetView so Android can capture a
                                        real backdrop blur (same as mini-player /
                                        sheets). */}
                                              <LockAwareToastHost />
                                              <PinLockGate />
                                              {/* NF-3.13: focus-lock planner + soft prompt (no-op on TV). */}
                                              <FocusLockHost />
                                              {/* NF-3.16: kids-mode guard, fard share, D34 re-consent. */}
                                              <CirclesHost />
                                              {/* D47: one-time notice after a device handoff wipe. */}
                                              <LocalDataHandoffHost />
                                              {/* First launch after installing from an invite / QR: open it. */}
                                              <DeferredInviteHost />
                                              {/* NF-2.23b: seasonal launcher icon (no-op on web / TV). */}
                                              <AppIconHost />
                                              {/* D85: remote kill switches + Home banner (fetch on launch / foreground). */}
                                              <RemoteConfigHost />
                                              <DeferredMiniPlayer />
                                              <TvRemoteBridge />
                                              <AnimatedSplashOverlay />
                                            </>
                                          }
                                        >
                                          <AppStack />
                                        </BlurTargetProvider>
                                      </AppVersionGate>
                                    </MiniPlayerInsetProvider>
                                  </AudioPlayerProvider>
                                </NotificationProvider>
                              </InAppNotificationsProvider>
                            </ContentReportProvider>
                          </ReviewPromptProvider>
                        </ToastProvider>
                      </PinLockProvider>
                    </AppVersionProvider>
                  </AuthProvider>
                </AppProviders>
              </Sentry.GlobalErrorBoundary>
            </WebLayoutDirectionBridge>
          </MunibThemeProvider>
        </AppApiProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});

export default Sentry.wrap(RootLayout);
