import { useEffect } from "react";
import { AppState, type AppStateStatus, Platform } from "react-native";

import { REMOTE_CONFIG_POLL_MS, refreshRemoteConfig } from "@/lib/remote-config";

function isForeground(): boolean {
  if (Platform.OS === "web") {
    return typeof document === "undefined" || document.visibilityState === "visible";
  }
  return AppState.currentState === "active";
}

/**
 * D85: loads the remote kill switches + banner — the stored copy first, then
 * the server's on launch, whenever the app returns to the foreground, and every
 * {@link REMOTE_CONFIG_POLL_MS} while it stays there (TVs and web tabs rarely
 * background). `refreshRemoteConfig` hydrates first and throttles to the cache
 * window. Renders nothing.
 */
export function RemoteConfigHost() {
  useEffect(() => {
    void refreshRemoteConfig({ force: true });

    const poll = setInterval(() => {
      if (isForeground()) void refreshRemoteConfig();
    }, REMOTE_CONFIG_POLL_MS);

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const onVisibility = () => {
        if (document.visibilityState === "visible") void refreshRemoteConfig();
      };
      document.addEventListener("visibilitychange", onVisibility);
      return () => {
        clearInterval(poll);
        document.removeEventListener("visibilitychange", onVisibility);
      };
    }

    const onAppState = (next: AppStateStatus) => {
      if (next === "active") void refreshRemoteConfig();
    };
    const subscription = AppState.addEventListener("change", onAppState);
    return () => {
      clearInterval(poll);
      subscription.remove();
    };
  }, []);

  return null;
}
