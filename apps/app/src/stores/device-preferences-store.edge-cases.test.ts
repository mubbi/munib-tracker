import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON } from "@/db/store";

import {
  DEFAULT_DEVICE_PREFERENCES,
  devicePreferencesStore,
  getDevicePreference,
  resetDevicePreferencesStore,
  resolveDevicePreferences,
  type StoredDevicePreferences,
  setDevicePreferences,
  splitDeviceUserPatch,
  stripDevicePreferenceFields,
  useDevicePreferences,
} from "./device-preferences-store";

const NOW = "2026-11-23T10:00:00.000Z";
const setItem = AsyncStorage.setItem as jest.Mock;

beforeEach(async () => {
  await AsyncStorage.clear();
  resetDevicePreferencesStore();
});

describe("resolveDevicePreferences", () => {
  it("falls back to the defaults without any legacy values", () => {
    expect(resolveDevicePreferences({})).toMatchObject({
      hapticsEnabled: DEFAULT_DEVICE_PREFERENCES.hapticsEnabled,
      audioVolume: DEFAULT_DEVICE_PREFERENCES.audioVolume,
      ttsVoiceByLang: DEFAULT_DEVICE_PREFERENCES.ttsVoiceByLang,
      preciseAdhan: undefined,
    });
  });

  it("uses the legacy synced values when the device has none", () => {
    expect(
      resolveDevicePreferences(
        {},
        { hapticsEnabled: false, audioVolume: 0.3, notificationPrefs: { preciseAdhan: true } },
        { ttsVoiceByLang: { ar: "maged" } },
      ),
    ).toMatchObject({
      hapticsEnabled: false,
      audioVolume: 0.3,
      preciseAdhan: true,
      ttsVoiceByLang: { ar: "maged" },
    });
  });

  it("keeps the device value over a legacy one", () => {
    expect(
      resolveDevicePreferences(
        { hapticsEnabled: true, audioVolume: 0.9, ttsVoiceByLang: { en: "samantha" } },
        { hapticsEnabled: false, audioVolume: 0.3 },
        { ttsVoiceByLang: { en: "daniel" } },
      ),
    ).toMatchObject({ hapticsEnabled: true, audioVolume: 0.9, ttsVoiceByLang: { en: "samantha" } });
  });
});

describe("notification prefs without preciseAdhan", () => {
  const notificationPrefs = { ...DEFAULT_USER_PREFERENCES.notificationPrefs };
  delete (notificationPrefs as { preciseAdhan?: boolean }).preciseAdhan;

  it("split leaves them in the synced rest", () => {
    const { device, rest } = splitDeviceUserPatch({ notificationPrefs });
    expect(device).toEqual({});
    expect(rest.notificationPrefs).toBe(notificationPrefs);
  });

  it("strip leaves them untouched", () => {
    expect(stripDevicePreferenceFields({ notificationPrefs }).notificationPrefs).toBe(
      notificationPrefs,
    );
  });
});

describe("devicePreferencesStore", () => {
  it("still becomes ready when the migration write fails", async () => {
    setItem.mockRejectedValueOnce(new Error("quota"));
    await devicePreferencesStore.getState().load();
    expect(devicePreferencesStore.getState()).toMatchObject({ isReady: true, prefs: {} });
  });

  it("shares one load between concurrent callers", async () => {
    const first = devicePreferencesStore.getState().load();
    expect(devicePreferencesStore.getState().load()).toBe(first);
    await first;
  });

  it("update keeps an existing migration stamp", async () => {
    await AsyncStorage.setItem(DB_KEYS.devicePreferences, JSON.stringify({ migratedAt: NOW }));
    await setDevicePreferences({ appIcon: "classic" });
    expect(await readJSON<StoredDevicePreferences | null>(DB_KEYS.devicePreferences, null)).toEqual(
      { migratedAt: NOW, appIcon: "classic" },
    );
    expect(getDevicePreference("appIcon")).toBe("classic");
  });

  it("update stamps a fresh blob", async () => {
    await setDevicePreferences({ tvShowFinanceTools: true });
    const stored = await readJSON<StoredDevicePreferences | null>(DB_KEYS.devicePreferences, null);
    expect(stored).toEqual({ migratedAt: expect.any(String), tvShowFinanceTools: true });
    expect(getDevicePreference("hapticsEnabled")).toBeUndefined();
  });

  it("useDevicePreferences follows the store", async () => {
    const { result } = await renderHook(() => useDevicePreferences());
    expect(result.current).toEqual({});
    await act(async () => {
      await setDevicePreferences({ audioVolume: 0.5 });
    });
    expect(result.current).toEqual({ audioVolume: 0.5 });
  });
});
