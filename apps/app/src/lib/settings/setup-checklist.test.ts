import { act } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { devicePreferencesStore } from "@/stores/device-preferences-store";
import { renderHookWithTheme } from "@/test-support/render";
import { PHONE_IOS, resetSettingsStores, TV } from "@/test-support/settings";

import {
  dismissLayoutTip,
  dismissSetupItems,
  LAYOUT_TIP_ID,
  loadSetupDismissed,
  markSetupReviewed,
  openSetupItem,
  pendingSetupItems,
  setupDismissStore,
  useDismissedSetupItems,
} from "./setup-checklist";
import { getSettingsSnapshot } from "./snapshot";
import type { SettingsSnapshot } from "./types";

function snapshot(overrides: Partial<SettingsSnapshot> = {}): SettingsSnapshot {
  return { ...getSettingsSnapshot(), ...overrides };
}

beforeEach(async () => {
  await resetSettingsStores();
  setupDismissStore.setState({ dismissed: [], isReady: false });
});

describe("pendingSetupItems", () => {
  it("lists every unset item on a fresh phone", () => {
    const base = snapshot();
    const s = snapshot({
      location: { ...base.location, source: "default" },
      prefs: {
        ...base.prefs,
        madhhab: undefined,
        notificationPrefs: { ...base.prefs.notificationPrefs, masterEnabled: false },
      },
      device: {},
    });
    expect(pendingSetupItems(s, PHONE_IOS).map((i) => i.id)).toEqual([
      "location",
      "notifications",
      "madhhab",
      "language",
      "method",
    ]);
  });

  it("returns nothing once everything is set, and never nags TV about reminders", () => {
    const base = snapshot();
    const done = snapshot({
      location: { ...base.location, source: "manual" },
      prefs: {
        ...base.prefs,
        madhhab: "hanafi",
        notificationPrefs: { ...base.prefs.notificationPrefs, masterEnabled: true },
      },
      device: { languageConfirmedAt: "2026-01-01", methodReviewedAt: "2026-01-01" },
    });
    expect(pendingSetupItems(done, PHONE_IOS)).toEqual([]);

    const tvOff = snapshot({
      ...done,
      prefs: {
        ...done.prefs,
        notificationPrefs: { ...done.prefs.notificationPrefs, masterEnabled: false },
      },
    });
    expect(pendingSetupItems(tvOff, TV)).toEqual([]);
    expect(pendingSetupItems(tvOff, PHONE_IOS).map((i) => i.settingId)).toEqual([
      "notifications.master",
    ]);
  });
});

describe("reviewed markers", () => {
  it("markSetupReviewed stores the language / method date", async () => {
    await act(() => markSetupReviewed("language", "2026-02-03T00:00:00.000Z"));
    await act(() => markSetupReviewed("method", "2026-02-04T00:00:00.000Z"));
    const prefs = devicePreferencesStore.getState().prefs;
    expect(prefs.languageConfirmedAt).toBe("2026-02-03T00:00:00.000Z");
    expect(prefs.methodReviewedAt).toBe("2026-02-04T00:00:00.000Z");
  });

  it("openSetupItem marks language / method reviewed and ignores other items", async () => {
    await act(() => openSetupItem("location"));
    expect(devicePreferencesStore.getState().prefs.methodReviewedAt).toBeUndefined();
    await act(() => openSetupItem("method"));
    expect(typeof devicePreferencesStore.getState().prefs.methodReviewedAt).toBe("string");
  });
});

describe("dismissals", () => {
  it("loads stored dismissals once", async () => {
    await writeJSON(DB_KEYS.settingsSetupDismissed, ["location"]);
    await loadSetupDismissed();
    expect(setupDismissStore.getState()).toEqual({ dismissed: ["location"], isReady: true });

    await writeJSON(DB_KEYS.settingsSetupDismissed, ["method"]);
    await loadSetupDismissed();
    expect(setupDismissStore.getState().dismissed).toEqual(["location"]);
  });

  it("merges dismissed ids without duplicates and persists them", async () => {
    await dismissSetupItems(["location", "method"]);
    await dismissSetupItems(["method"]);
    await dismissLayoutTip();
    expect(setupDismissStore.getState().dismissed).toEqual(["location", "method", LAYOUT_TIP_ID]);
    await expect(readJSON(DB_KEYS.settingsSetupDismissed, [])).resolves.toEqual([
      "location",
      "method",
      LAYOUT_TIP_ID,
    ]);
  });

  it("useDismissedSetupItems follows the store", async () => {
    const { result } = await renderHookWithTheme(() => useDismissedSetupItems());
    expect(result.current).toEqual([]);
    await act(async () => {
      setupDismissStore.setState({ dismissed: ["madhhab"] });
    });
    expect(result.current).toEqual(["madhhab"]);
  });
});
