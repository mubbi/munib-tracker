import { useEffect } from "react";
import { AppState, type AppStateStatus, Platform } from "react-native";

import { hydrateRemoteConfig, refreshRemoteConfig } from "@/lib/remote-config";

/**
 * D85: loads the remote kill switches + banner — the stored copy first, then
 * the server's on launch and whenever the app returns to the foreground
 * (`refreshRemoteConfig` throttles to the cache window). Renders nothing.
 */
export function RemoteConfigHost() {
  useEffect(() => {
    void hydrateRemoteConfig();
    void refreshRemoteConfig({ force: true });

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const onVisibility = () => {
        if (document.visibilityState === "visible") void refreshRemoteConfig();
      };
      document.addEventListener("visibilitychange", onVisibility);
      return () => document.removeEventListener("visibilitychange", onVisibility);
    }

    const onAppState = (next: AppStateStatus) => {
      if (next === "active") void refreshRemoteConfig();
    };
    const subscription = AppState.addEventListener("change", onAppState);
    return () => subscription.remove();
  }, []);

  return null;
}
