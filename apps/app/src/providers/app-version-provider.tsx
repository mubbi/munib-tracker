import {
  type AppVersionMeta,
  mergeAppVersionMeta,
  setAppVersionInfo,
  setVersionMetaCallback,
  type UpdateRequired,
} from "@munib-tracker/api-client";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAppVersionBackgroundSync } from "@/hooks/use-app-version-background-sync";
import {
  dismissSoftUpdate,
  isSoftUpdateDismissed,
  isSoftUpdateDismissedSync,
} from "@/lib/app/app-update-dismiss";
import {
  isHardUpdateBlockingApp,
  isPendingUpdate,
  normalizeIncomingVersionMeta,
  shouldShowSettingsUpdateBadge,
  shouldShowUpdateModal,
} from "@/lib/app/app-version-policy";
import { resolveAppPlatform } from "@/lib/app/resolve-app-platform";
import { resolveAppVersion } from "@/lib/app/resolve-app-version";
import { isTV } from "@/lib/platform/is-tv";
import { useAuth } from "@/providers/auth-provider";

export type AppVersionContextValue = {
  clientVersion: string;
  versionMeta: AppVersionMeta | null;
  updateRequired: UpdateRequired;
  hasPendingUpdate: boolean;
  updatePromptDismissed: boolean;
  showUpdateModal: boolean;
  isHardUpdateBlocking: boolean;
  showSettingsBadge: boolean;
  dismissUpdatePrompt: () => void;
  openUpdatePrompt: () => void;
};

const AppVersionContext = createContext<AppVersionContextValue | null>(null);

function applyVersionMeta(
  prev: AppVersionMeta | null,
  incoming: AppVersionMeta,
  clientVersion: string,
): AppVersionMeta | null {
  if (incoming.updateRequired === "none") return null;
  const merged = mergeAppVersionMeta(prev, incoming);
  if (merged.updateRequired === "none") return null;
  return normalizeIncomingVersionMeta(prev, merged, clientVersion);
}

/**
 * Same policy, field by field. Every API response carries the version headers,
 * so an unchanged policy arrives as a new object many times a session; keeping
 * the previous object stops each one from re-opening a dismissed prompt.
 */
function sameVersionMeta(a: AppVersionMeta | null, b: AppVersionMeta | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.updateRequired === b.updateRequired &&
    a.latestVersion === b.latestVersion &&
    a.minSoftVersion === b.minSoftVersion &&
    a.minHardVersion === b.minHardVersion &&
    (a.message ?? null) === (b.message ?? null) &&
    (a.storeUrl ?? null) === (b.storeUrl ?? null)
  );
}

export function AppVersionProvider({ children }: { children: ReactNode }) {
  const { isReady } = useAuth();
  const clientVersion = resolveAppVersion();
  const clientPlatform = resolveAppPlatform();
  setAppVersionInfo(clientVersion, clientPlatform);

  const [versionMeta, setVersionMeta] = useState<AppVersionMeta | null>(null);
  const [localDismissed, setLocalDismissed] = useState(false);
  const [modalForcedOpen, setModalForcedOpen] = useState(false);
  const versionMetaRef = useRef<AppVersionMeta | null>(null);
  // Read by the stable handlers / sync callback; synced after commit.
  useLayoutEffect(() => {
    versionMetaRef.current = versionMeta;
  }, [versionMeta]);

  const targetVersion = versionMeta?.latestVersion ?? "";
  const updateRequired: UpdateRequired = versionMeta?.updateRequired ?? "none";

  // Reset the dismiss / forced-open state only when the policy itself moves (a new
  // target version or level) — not for every response that repeats it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: targetVersion / updateRequired are reset triggers, not reads
  useEffect(() => {
    setLocalDismissed(false);
    setModalForcedOpen(false);
  }, [targetVersion, updateRequired]);

  const updatePromptDismissed = useMemo(() => {
    if (updateRequired !== "soft" || !targetVersion) return false;
    return localDismissed || isSoftUpdateDismissedSync(targetVersion);
  }, [updateRequired, targetVersion, localDismissed]);

  // Native keeps dismissals in AsyncStorage only (the sync read above is web-only):
  // apply a dismissal from a previous session once it has loaded.
  useEffect(() => {
    if (updateRequired !== "soft" || !targetVersion) return;
    let cancelled = false;
    void isSoftUpdateDismissed(targetVersion)
      .then((dismissed) => {
        if (dismissed && !cancelled) setLocalDismissed(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [updateRequired, targetVersion]);

  const dismissUpdatePrompt = useCallback(() => {
    setModalForcedOpen(false);
    const current = versionMetaRef.current;
    if (current?.updateRequired === "soft" && current.latestVersion) {
      setLocalDismissed(true);
      void dismissSoftUpdate(current.latestVersion);
    }
  }, []);

  const openUpdatePrompt = useCallback(() => {
    setModalForcedOpen(true);
  }, []);

  useEffect(() => {
    setAppVersionInfo(clientVersion, clientPlatform);
  }, [clientVersion, clientPlatform]);

  const ingestVersionMeta = useCallback(
    (meta: AppVersionMeta) => {
      // TV builds are versioned on their own (EXPO_ANDROID_TV_APP_VERSION /
      // EXPO_TVOS_APP_VERSION) but report the same platform as the phone app, and
      // the API has no TV platform yet. Applying the phone policy would put every
      // TV install behind a permanent "Update required" gate.
      if (isTV()) return;
      setVersionMeta((prev) => {
        const next = applyVersionMeta(prev, meta, clientVersion);
        return sameVersionMeta(prev, next) ? prev : next;
      });
    },
    [clientVersion],
  );

  useEffect(() => {
    setVersionMetaCallback(ingestVersionMeta);
    return () => setVersionMetaCallback(null);
  }, [ingestVersionMeta]);

  useAppVersionBackgroundSync(ingestVersionMeta, isReady);

  const hasPendingUpdate = isPendingUpdate(versionMeta);
  const showUpdateModal =
    modalForcedOpen || shouldShowUpdateModal(versionMeta, updatePromptDismissed);
  const isHardUpdateBlocking = isHardUpdateBlockingApp(
    updateRequired,
    showUpdateModal,
    versionMeta,
  );
  const showSettingsBadge = shouldShowSettingsUpdateBadge(versionMeta, updatePromptDismissed);

  return (
    <AppVersionContext.Provider
      value={{
        clientVersion,
        versionMeta,
        updateRequired,
        hasPendingUpdate,
        updatePromptDismissed,
        showUpdateModal,
        isHardUpdateBlocking,
        showSettingsBadge,
        dismissUpdatePrompt,
        openUpdatePrompt,
      }}
    >
      {children}
    </AppVersionContext.Provider>
  );
}

export function useAppVersion(): AppVersionContextValue {
  const ctx = useContext(AppVersionContext);
  if (!ctx) throw new Error("useAppVersion must be used within AppVersionProvider");
  return ctx;
}

export function useAppVersionOptional(): AppVersionContextValue | null {
  return useContext(AppVersionContext);
}
