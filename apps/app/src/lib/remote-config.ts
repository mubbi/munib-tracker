import { apiFetch } from "@munib-tracker/api-client";
import {
  defaultRemoteConfig,
  type ModelSources,
  parseRemoteConfig,
  REMOTE_CONFIG_CACHE_SECONDS,
  type RemoteConfig,
  type RemoteConfigBanner,
  type RemoteConfigSwitch,
  remoteConfigBannerFor,
} from "@munib-tracker/shared/remote-config";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { resolveAppVersionPlatform } from "@/lib/app/resolve-app-platform";
import { attempt } from "@/lib/attempt";
import { createStore, useStore } from "@/stores/create-store";

/**
 * Remote config (D85): ops kill switches + one in-app banner from the public
 * `GET /remote-config`. Fetched on launch, on foreground and every
 * {@link REMOTE_CONFIG_POLL_MS} in the foreground (at most once per
 * {@link REMOTE_CONFIG_CACHE_SECONDS}); the last good copy is kept on the
 * device so an offline launch keeps the last state. Fail-open: until something
 * loads, or if the body is malformed, every switch is on and there is no
 * banner. A failed fetch keeps whatever is already loaded.
 */

/** Last good config (AsyncStorage / localStorage on web). Not user data. */
export const REMOTE_CONFIG_STORAGE_KEY = "@munib_tracker_remote_config";
/** Id of the banner the user dismissed (a new banner id shows again). */
export const REMOTE_BANNER_DISMISSED_KEY = "@munib_tracker_remote_banner_dismissed";
/** Background work — give up sooner than a user action. */
export const REMOTE_CONFIG_FETCH_TIMEOUT_MS = 10_000;
/**
 * Re-check while the app stays in the foreground: a TV or a pinned web tab can
 * run for hours without a foreground event, so a switch would otherwise never
 * reach it. Also retries a launch fetch that failed (offline at start-up).
 */
export const REMOTE_CONFIG_POLL_MS = 15 * 60_000;
const MIN_REFRESH_MS = REMOTE_CONFIG_CACHE_SECONDS * 1000;

type RemoteConfigState = {
  config: RemoteConfig;
  dismissedBannerId: string | null;
};

export const remoteConfigStore = createStore<RemoteConfigState>(() => ({
  config: defaultRemoteConfig(),
  dismissedBannerId: null,
}));

let hydration: Promise<void> | null = null;
let inFlight: Promise<void> | null = null;
let lastFetchStartedAt = 0;
/** A fresh server copy landed — the persisted one must not overwrite it. */
let fetchedThisLaunch = false;

function parseStored(raw: string | null): RemoteConfig | null {
  if (!raw) return null;
  const parsed = attemptJson(raw);
  return parsed === undefined ? null : parseRemoteConfig(parsed);
}

function attemptJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

async function readItem(key: string): Promise<string | null> {
  const result = await attempt(() => AsyncStorage.getItem(key));
  return result.ok ? result.value : null;
}

/** Loads the persisted config + banner dismissal once per launch. Never throws. */
export function hydrateRemoteConfig(): Promise<void> {
  hydration ??= (async () => {
    const [rawConfig, dismissed] = await Promise.all([
      readItem(REMOTE_CONFIG_STORAGE_KEY),
      readItem(REMOTE_BANNER_DISMISSED_KEY),
    ]);
    const stored = parseStored(rawConfig);
    remoteConfigStore.setState({
      dismissedBannerId: dismissed || null,
      ...(stored && !fetchedThisLaunch ? { config: stored } : null),
    });
  })();
  return hydration;
}

/**
 * Fetches the server copy. Throttled to once per cache window unless `force`;
 * concurrent callers share one request. Never throws.
 */
export function refreshRemoteConfig(options: { force?: boolean } = {}): Promise<void> {
  if (inFlight) return inFlight;
  if (!options.force && Date.now() - lastFetchStartedAt < MIN_REFRESH_MS) {
    return Promise.resolve();
  }
  lastFetchStartedAt = Date.now();
  const run = async () => {
    await hydrateRemoteConfig();
    const result = await attempt(() =>
      apiFetch<unknown>(
        { url: "/remote-config", method: "GET", headers: { accept: "application/json" } },
        // Public endpoint: a 401 is not a session problem.
        { skipAuthRefresh: true, timeoutMs: REMOTE_CONFIG_FETCH_TIMEOUT_MS },
      ),
    );
    // Offline / server down / older API without the endpoint: keep what we have.
    if (!result.ok) return;
    const config = parseRemoteConfig(result.value);
    fetchedThisLaunch = true;
    remoteConfigStore.setState({ config });
    await attempt(() => AsyncStorage.setItem(REMOTE_CONFIG_STORAGE_KEY, JSON.stringify(config)));
  };
  inFlight = run().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Non-React read of a switch (sync engine, push helpers). */
export function isFeatureSwitchOn(name: RemoteConfigSwitch): boolean {
  return remoteConfigStore.getState().config.switches[name];
}

/** Admin download sources for pinned files (D91); `{}` until remote config loads. */
export function getModelSources(): ModelSources {
  return remoteConfigStore.getState().config.modelSources;
}

/** Reactive {@link getModelSources} (privacy card host list). */
export function useModelSources(): ModelSources {
  return useStore(remoteConfigStore, (s) => s.config.modelSources);
}

/** False while ops have switched the feature off (D85). */
export function useFeatureSwitch(name: RemoteConfigSwitch): boolean {
  return useStore(remoteConfigStore, (s) => s.config.switches[name]);
}

/** The banner for this platform, unless the user dismissed this one. */
export function useRemoteBanner(): RemoteConfigBanner | null {
  return useStore(remoteConfigStore, (s) => {
    const banner = remoteConfigBannerFor(s.config, resolveAppVersionPlatform());
    return banner && banner.id !== s.dismissedBannerId ? banner : null;
  });
}

/** Hide this banner until ops publish a different one. */
export function dismissRemoteBanner(id: string): void {
  remoteConfigStore.setState({ dismissedBannerId: id });
  void attempt(() => AsyncStorage.setItem(REMOTE_BANNER_DISMISSED_KEY, id));
}

/** Test-only: forget module state between cases. */
export function __resetRemoteConfigForTests(): void {
  hydration = null;
  inFlight = null;
  lastFetchStartedAt = 0;
  fetchedThisLaunch = false;
  remoteConfigStore.setState({ config: defaultRemoteConfig(), dismissedBannerId: null });
}
