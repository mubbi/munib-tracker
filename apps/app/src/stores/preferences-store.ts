import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import { matchDeviceLocale } from "@munib-tracker/shared/i18n";
import type {
  AppLocale,
  NotificationPreferences,
  PrayerId,
  UserPreferences,
  WeatherPreferences,
} from "@munib-tracker/shared/types";
import * as Localization from "expo-localization";

import { initDatabase, PreferencesRepository } from "@/db";
import { bootstrapAppLocale, changeAppLocale } from "@/i18n";
import { syncHapticsEnabled } from "@/lib/haptics";
import { setHijriAdjustment } from "@/lib/hijri";
import { willRequireNativeReloadForLocale } from "@/lib/i18n/rtl";
import { migrateStoredReadingDisplay } from "@/lib/settings/reading-display-migration";
import { clearPreferencesDirty, markPreferencesDirty } from "@/lib/sync/preferences-cloud-sync";
import {
  cancelScheduledPreferencesCloudSync,
  pushPreferencesNow,
  schedulePreferencesCloudSync,
} from "@/lib/sync/push-preferences";

import { createStore, useStore } from "./create-store";
import {
  DEVICE_USER_PREF_KEYS,
  type DevicePreferences,
  devicePreferencesStore,
  overlayDeviceOnUserPrefs,
  splitDeviceUserPatch,
} from "./device-preferences-store";

/** B4: readers see this device's values over the legacy synced fields. */
function withDevice(prefs: UserPreferences): UserPreferences {
  return overlayDeviceOnUserPrefs(prefs, devicePreferencesStore.getState().prefs);
}

/**
 * B4: a device value cleared to `undefined` (Remove photo) must disappear for
 * readers too. The overlay only applies values that are set, so the old one
 * would stay in the in-memory prefs, and the legacy synced copy would come back
 * after a restart. Drops both, without stamping `updatedAt` (no cloud push).
 */
async function clearDeviceFields(device: Partial<DevicePreferences>): Promise<void> {
  const cleared = DEVICE_USER_PREF_KEYS.filter(
    (key) => Object.hasOwn(device, key) && device[key] === undefined,
  );
  if (cleared.length === 0) return;
  const legacy = Object.fromEntries(cleared.map((key) => [key, undefined]));
  // Quota / private mode: still clear it in memory for this session.
  const stored = await PreferencesRepository.patchLocal(legacy).catch(() => null);
  // The stored value is the default now (`undefined` for an optional field).
  const restored = Object.fromEntries(cleared.map((key) => [key, stored?.[key]]));
  preferencesStore.setState({
    prefs: withDevice({ ...preferencesStore.getState().prefs, ...restored }),
  });
}

/** Shallow merge for optimistic UI — matches repository defaults for nested blobs. */
function mergePrefs(current: UserPreferences, patch: Partial<UserPreferences>): UserPreferences {
  return {
    ...current,
    ...patch,
    notificationPrefs: patch.notificationPrefs
      ? { ...current.notificationPrefs, ...patch.notificationPrefs }
      : current.notificationPrefs,
    fontPrefs: patch.fontPrefs
      ? {
          ...current.fontPrefs,
          ...patch.fontPrefs,
          arabic: { ...current.fontPrefs.arabic, ...patch.fontPrefs.arabic },
          translation: { ...current.fontPrefs.translation, ...patch.fontPrefs.translation },
        }
      : current.fontPrefs,
    weatherPrefs: patch.weatherPrefs
      ? { ...current.weatherPrefs, ...patch.weatherPrefs }
      : current.weatherPrefs,
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
  };
}

/** Stored prefs after one-time migrations (D13 `readingDisplay` seeded from the legacy toggles). */
async function readPrefsWithMigrations(): Promise<UserPreferences> {
  const prefs = await PreferencesRepository.get();
  if (prefs.readingDisplay) return prefs;
  const readingDisplay = await migrateStoredReadingDisplay();
  return readingDisplay ? { ...prefs, readingDisplay } : PreferencesRepository.get();
}

/**
 * Local preference writes in flight, and a counter bumped as each starts and
 * ends. `refreshFromDb` (run after cloud sync) reads storage without the
 * write lock; a read that overlapped a local write may predate it, and setting
 * it would put the old values back in memory. The nested setters then build
 * from that memory, so the next toggle would also write the old values back.
 */
let writesInFlight = 0;
let writeEpoch = 0;

async function trackedWrite<T>(task: () => Promise<T>): Promise<T> {
  writesInFlight += 1;
  writeEpoch += 1;
  try {
    return await task();
  } finally {
    writesInFlight -= 1;
    writeEpoch += 1;
  }
}

/** Attempts `refreshFromDb` makes before leaving memory to the writers. */
const REFRESH_ATTEMPTS = 3;

function scheduleCloudSync(prefs: UserPreferences): void {
  markPreferencesDirty();
  schedulePreferencesCloudSync(prefs);
}

export interface PreferencesState {
  prefs: UserPreferences;
  isReady: boolean;

  /** Initial hydration — applies saved locale / RTL once at app start. */
  load: () => Promise<void>;
  /** Reload in-memory prefs from SQLite without locale or RTL side effects. */
  refreshFromDb: () => Promise<void>;
  update: (patch: Partial<UserPreferences>) => Promise<void>;
  /** App UI language — persists, applies strings, and flips RTL when needed. */
  setLocale: (locale: AppLocale) => Promise<void>;
  setNotificationPrefs: (patch: Partial<NotificationPreferences>) => Promise<void>;
  setWeatherPrefs: (patch: Partial<WeatherPreferences>) => Promise<void>;
  setPrayerAlert: (prayerId: PrayerId, enabled: boolean) => Promise<void>;
  toggleFavorite: (zikrId: string) => Promise<void>;
  setFavoriteOrder: (order: string[]) => Promise<void>;
}

export const preferencesStore = createStore<PreferencesState>((set, get) => ({
  prefs: DEFAULT_USER_PREFERENCES,
  isReady: false,

  async load() {
    if (get().isReady) return;

    try {
      await initDatabase();
      // Device preferences first (one-time migration from the legacy synced fields).
      await devicePreferencesStore.getState().load();
      let prefs = await readPrefsWithMigrations();

      if (!prefs.hasCompletedOnboarding && prefs.locale === "en") {
        const deviceTags = Localization.getLocales().map((l) => l.languageTag);
        const matched = matchDeviceLocale(deviceTags);
        if (matched && matched !== "en") {
          prefs = await PreferencesRepository.update({
            locale: matched,
            translationLocale: matched,
          });
        }
      }

      set({ prefs: withDevice(prefs) });
      await bootstrapAppLocale(prefs.locale);
    } finally {
      // Always unblock startup. When a native RTL reload succeeds, JS remounts
      // before the user sees UI; when reloadAppAsync fails, we must not leave
      // the app stuck on the splash screen forever.
      set({ isReady: true });
    }
  },

  async refreshFromDb() {
    for (let attempt = 0; attempt < REFRESH_ATTEMPTS; attempt += 1) {
      const epoch = writeEpoch;
      const prefs = await readPrefsWithMigrations();
      // Only a read no local write overlapped is current; otherwise read again
      // (each writer also sets memory from storage when it lands).
      if (writesInFlight === 0 && epoch === writeEpoch) {
        set({ prefs: withDevice(prefs) });
        return;
      }
    }
  },

  update(input) {
    return trackedWrite(async () => {
      // B4: device-only values (haptics, cache toggles, volume…) never enter the synced blob.
      const { device, rest: patch } = splitDeviceUserPatch(input);
      if (Object.keys(device).length > 0) {
        await devicePreferencesStore.getState().update(device);
        await clearDeviceFields(device);
        if (Object.keys(patch).length === 0) return;
      }
      const previous = get().prefs;
      set({ prefs: mergePrefs(previous, patch) });
      try {
        const prefs = await PreferencesRepository.update(patch);
        set({ prefs: withDevice(prefs) });
        scheduleCloudSync(prefs);
      } catch {
        set({ prefs: previous });
      }
    });
  },

  setLocale(locale) {
    return trackedWrite(async () => {
      cancelScheduledPreferencesCloudSync();
      const previous = get().prefs;
      set({ prefs: mergePrefs(previous, { locale }) });
      try {
        const prefs = await PreferencesRepository.update({ locale });
        set({ prefs: withDevice(prefs) });
        markPreferencesDirty();

        const willReload = willRequireNativeReloadForLocale(locale);

        // A native reload discards debounced sync timers — push locale immediately
        // so the server snapshot matches after restart.
        if (willReload) {
          try {
            const pushed = await pushPreferencesNow(prefs);
            if (pushed) clearPreferencesDirty();
          } catch {
            // Offline — next foreground sync will retry.
          }
        }

        const reloaded = await changeAppLocale(locale);
        if (!reloaded && !willReload) {
          schedulePreferencesCloudSync(prefs);
        }
      } catch {
        set({ prefs: previous });
      }
    });
  },

  setNotificationPrefs(input) {
    return trackedWrite(async () => {
      // B4: `preciseAdhan` mirrors an Android permission on this device only.
      const { preciseAdhan, ...patch } = input;
      if (preciseAdhan !== undefined) {
        await devicePreferencesStore.getState().update({ preciseAdhan });
        if (Object.keys(patch).length === 0) return;
      }
      const previous = get().prefs;
      const optimistic = mergePrefs(previous, {
        notificationPrefs: { ...previous.notificationPrefs, ...patch },
      });
      set({ prefs: optimistic });
      try {
        const current = get().prefs;
        const prefs = await PreferencesRepository.update({
          notificationPrefs: { ...current.notificationPrefs, ...patch },
        });
        set({ prefs: withDevice(prefs) });
        scheduleCloudSync(prefs);
      } catch {
        set({ prefs: previous });
      }
    });
  },

  setWeatherPrefs(patch) {
    return trackedWrite(async () => {
      const previous = get().prefs;
      const optimistic = mergePrefs(previous, {
        weatherPrefs: { ...previous.weatherPrefs, ...patch },
      });
      set({ prefs: optimistic });
      try {
        const current = get().prefs;
        const prefs = await PreferencesRepository.update({
          weatherPrefs: { ...current.weatherPrefs, ...patch },
        });
        set({ prefs: withDevice(prefs) });
        scheduleCloudSync(prefs);
      } catch {
        set({ prefs: previous });
      }
    });
  },

  setPrayerAlert(prayerId, enabled) {
    return trackedWrite(async () => {
      const previous = get().prefs;
      const optimistic = mergePrefs(previous, {
        prayerAlerts: { ...previous.prayerAlerts, [prayerId]: enabled },
      });
      set({ prefs: optimistic });
      try {
        const prefs = await PreferencesRepository.update({
          prayerAlerts: { ...get().prefs.prayerAlerts, [prayerId]: enabled },
        });
        set({ prefs: withDevice(prefs) });
        scheduleCloudSync(prefs);
      } catch {
        set({ prefs: previous });
      }
    });
  },

  toggleFavorite(zikrId) {
    return trackedWrite(async () => {
      const prefs = await PreferencesRepository.toggleFavorite(zikrId);
      set({ prefs: withDevice(prefs) });
      scheduleCloudSync(prefs);
    });
  },

  setFavoriteOrder(order) {
    return trackedWrite(async () => {
      const prefs = await PreferencesRepository.setFavoriteOrder(order);
      set({ prefs: withDevice(prefs) });
      scheduleCloudSync(prefs);
    });
  },
}));

export function usePreferences(): UserPreferences {
  return useStore(preferencesStore, (s) => s.prefs);
}

export function usePreferencesReady(): boolean {
  return useStore(preferencesStore, (s) => s.isReady);
}

export function useFavoriteZikrIds(): string[] {
  return useStore(preferencesStore, (s) => s.prefs.favoriteZikrOrder);
}

export function useIsFavoriteZikr(zikrId: string): boolean {
  return useStore(preferencesStore, (s) => s.prefs.favoriteZikrIds.includes(zikrId));
}

// Stable singleton — actions never change reference, so no subscription needed.
const preferencesActions = {
  load: (...args: Parameters<PreferencesState["load"]>) =>
    preferencesStore.getState().load(...args),
  refreshFromDb: (...args: Parameters<PreferencesState["refreshFromDb"]>) =>
    preferencesStore.getState().refreshFromDb(...args),
  update: (...args: Parameters<PreferencesState["update"]>) =>
    preferencesStore.getState().update(...args),
  setLocale: (...args: Parameters<PreferencesState["setLocale"]>) =>
    preferencesStore.getState().setLocale(...args),
  setNotificationPrefs: (...args: Parameters<PreferencesState["setNotificationPrefs"]>) =>
    preferencesStore.getState().setNotificationPrefs(...args),
  setWeatherPrefs: (...args: Parameters<PreferencesState["setWeatherPrefs"]>) =>
    preferencesStore.getState().setWeatherPrefs(...args),
  setPrayerAlert: (...args: Parameters<PreferencesState["setPrayerAlert"]>) =>
    preferencesStore.getState().setPrayerAlert(...args),
  toggleFavorite: (...args: Parameters<PreferencesState["toggleFavorite"]>) =>
    preferencesStore.getState().toggleFavorite(...args),
  setFavoriteOrder: (...args: Parameters<PreferencesState["setFavoriteOrder"]>) =>
    preferencesStore.getState().setFavoriteOrder(...args),
} as const;

export function usePreferencesActions() {
  return preferencesActions;
}

// `Listener` is a zero-arg notification (see create-store.ts); read the current
// state via getState() rather than a listener argument that is never passed.
preferencesStore.subscribe(() => {
  syncHapticsEnabled(preferencesStore.getState().prefs.hapticsEnabled);
  // D14: every Hijri date in the app follows the user's adjustment (no-op when unchanged).
  setHijriAdjustment(preferencesStore.getState().prefs.hijriAdjustment);
});
syncHapticsEnabled(preferencesStore.getState().prefs.hapticsEnabled);
setHijriAdjustment(preferencesStore.getState().prefs.hijriAdjustment);
// B4: a device-preference write re-overlays the in-memory prefs readers see.
devicePreferencesStore.subscribe(() => {
  const current = preferencesStore.getState().prefs;
  const next = withDevice(current);
  if (next !== current) preferencesStore.setState({ prefs: next });
});
