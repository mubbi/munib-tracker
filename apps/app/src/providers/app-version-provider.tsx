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
  repromptsEveryLaunch,
  shouldShowSettingsUpdateBadge,
  shouldShowUpdateModal,
} from "@/lib/app/app-version-policy";
import { resolveAppVersionPlatform } from "@/lib/app/resolve-app-platform";
import { resolveAppVersion } from "@/lib/app/resolve-app-version";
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
  /**
   * Below the soft minimum: closing the prompt lasts only until the next launch, so
   * the dismiss action is "Not now" rather than "Remind me in Settings".
   */
  repromptsEveryLaunch: boolean;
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
  // Phone, web, Apple TV, Android TV and Fire TV each report their own version platform, so the
  // API compares this build against its own `app_versions` row (never the phone's).
  const clientPlatform = resolveAppVersionPlatform();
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
  // Memoized: a bare derived value used as a `useMemo` dep makes the React Compiler bail
  // out of this whole provider ("existing memoization could not be preserved").
  const reprompts = useMemo(
    () => repromptsEveryLaunch(clientVersion, versionMeta),
    [clientVersion, versionMeta],
  );

  // Reset the dismiss / forced-open state only when the policy itself moves (a new
  // target version or level) — not for every response that repeats it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: targetVersion / updateRequired are reset triggers, not reads
  useEffect(() => {
    setLocalDismissed(false);
    setModalForcedOpen(false);
  }, [targetVersion, updateRequired]);

  // A stored dismissal only counts at or above the soft minimum; below it, only a
  // dismissal from this launch (`localDismissed`, never persisted) hides the prompt.
  const updatePromptDismissed = useMemo(() => {
    if (updateRequired !== "soft" || !targetVersion) return false;
    if (localDismissed) return true;
    return !reprompts && isSoftUpdateDismissedSync(targetVersion);
  }, [updateRequired, targetVersion, localDismissed, reprompts]);

  // Native keeps dismissals in AsyncStorage only (the sync read above is web-only):
  // apply a dismissal from a previous session once it has loaded.
  useEffect(() => {
    if (updateRequired !== "soft" || !targetVersion || reprompts) return;
    let cancelled = false;
    void isSoftUpdateDismissed(targetVersion)
      .then((dismissed) => {
        if (dismissed && !cancelled) setLocalDismissed(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [updateRequired, targetVersion, reprompts]);

  const dismissUpdatePrompt = useCallback(() => {
    setModalForcedOpen(false);
    const current = versionMetaRef.current;
    if (current?.updateRequired === "soft" && current.latestVersion) {
      setLocalDismissed(true);
      // Below the soft minimum the prompt must return next launch: don't persist.
      if (!repromptsEveryLaunch(clientVersion, current)) {
        void dismissSoftUpdate(current.latestVersion);
      }
    }
  }, [clientVersion]);

  const openUpdatePrompt = useCallback(() => {
    setModalForcedOpen(true);
  }, []);

  useEffect(() => {
    setAppVersionInfo(clientVersion, clientPlatform);
  }, [clientVersion, clientPlatform]);

  const ingestVersionMeta = useCallback(
    (meta: AppVersionMeta) => {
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
        repromptsEveryLaunch: reprompts,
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
