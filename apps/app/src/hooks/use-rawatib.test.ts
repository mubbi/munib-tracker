import type { UserPreferences } from "@munib-tracker/shared/types";
import { act, renderHook } from "@testing-library/react-native";

import { preferencesStore } from "@/stores/preferences-store";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";

import { useRawatibConfig, useTodayRawatibProgress, useWitrQaza } from "./use-rawatib";

beforeEach(async () => {
  await resetPreferences();
});

afterEach(() => {
  restoreTrackerStore();
});

describe("useRawatibConfig", () => {
  it("follows the school default when the user has not chosen", async () => {
    await setPreferences({ madhhab: "hanafi" });
    const { result } = await renderHook(() => useRawatibConfig());

    expect(result.current).toMatchObject({
      enabled: true,
      preset: 12,
      presetSource: "school",
      school: "hanafi",
      needsChoice: false,
    });
  });

  it("asks for a choice with no school and no stored setup", async () => {
    await setPreferences({ madhhab: null });
    const { result } = await renderHook(() => useRawatibConfig());

    expect(result.current.needsChoice).toBe(true);
    expect(result.current.enabled).toBe(false);
  });

  it("recomputes when the stored rawatib setup changes", async () => {
    await setPreferences({ madhhab: "hanafi" });
    const { result } = await renderHook(() => useRawatibConfig());
    const before = result.current;

    await act(async () => {
      const prefs = preferencesStore.getState().prefs;
      preferencesStore.setState({
        prefs: { ...prefs, rawatib: { enabled: false, preset: 10, extras: [] } },
      });
    });

    expect(result.current).not.toBe(before);
    expect(result.current).toMatchObject({ enabled: false, preset: 10, presetSource: "user" });
  });
});

describe("useWitrQaza", () => {
  it.each<
    [Partial<UserPreferences>, { enabled: boolean; schoolDefault: boolean; isCustom: boolean }]
  >([
    [{ madhhab: "hanafi" }, { enabled: true, schoolDefault: true, isCustom: false }],
    [{ madhhab: "shafii" }, { enabled: false, schoolDefault: false, isCustom: false }],
    [
      { madhhab: "hanafi", witrQaza: false },
      { enabled: false, schoolDefault: true, isCustom: true },
    ],
    [
      { madhhab: "shafii", witrQaza: true },
      { enabled: true, schoolDefault: false, isCustom: true },
    ],
  ])("resolves %j", async (prefs, expected) => {
    await setPreferences(prefs);
    const { result } = await renderHook(() => useWitrQaza());

    expect(result.current).toEqual(expected);
  });
});

describe("useTodayRawatibProgress", () => {
  it("counts today's completed mu'akkadah rakahs toward the preset", async () => {
    await setPreferences({ rawatib: { enabled: true, preset: 12, extras: [] } });
    await seedTrackerStore({
      prayerStatus: {
        fajr_before: "completed",
        dhuhr_before: "completed",
        maghrib_after: "missed",
      },
      prayerRakahs: {},
    });
    const { result } = await renderHook(() => useTodayRawatibProgress());

    expect(result.current).toEqual({ done: 6, target: 12 });
  });

  it("uses logged rakahs and the 10 preset", async () => {
    await setPreferences({ rawatib: { enabled: true, preset: 10, extras: [] } });
    await seedTrackerStore({
      prayerStatus: { fajr_before: "completed", dhuhr_before: "completed" },
      prayerRakahs: { dhuhr_before: 4 },
    });
    const { result } = await renderHook(() => useTodayRawatibProgress());

    expect(result.current).toEqual({ done: 6, target: 10 });
  });
});
