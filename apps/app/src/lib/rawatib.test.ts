import { RAWATIB_IDS } from "@munib-tracker/shared/constants";
import type { RawatibExtraPrayer } from "@munib-tracker/shared/types";
import { rawatibRowState, rawatibWindow } from "@munib-tracker/shared/utils";

import {
  isRawatibExtra,
  nextRawatibPreferences,
  rawatibChipKey,
  rawatibDayTimes,
  rawatibRakahsDone,
  setWitrQazaPreference,
  startRawatib,
  updateRawatibPreferences,
} from "@/lib/rawatib";
import { preferencesStore } from "@/stores/preferences-store";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

describe("rawatibDayTimes (visibility windows from real prayer times)", () => {
  it("returns null for the default display location (every row stays visible)", () => {
    expect(rawatibDayTimes(buildStoredLocation({ source: "default" }), new Date())).toBeNull();
  });

  it("orders every window across a DST change (New York, spring forward)", () => {
    const location = buildStoredLocation({
      latitude: 40.7128,
      longitude: -74.006,
      timeZone: "America/New_York",
    });
    // 2026-03-08: US clocks jump forward at 02:00 local.
    const times = rawatibDayTimes(location, new Date("2026-03-08T16:00:00Z"));
    expect(times).not.toBeNull();
    if (!times) return;
    expect(times.fajr < times.sunrise && times.sunrise < times.dhuhr).toBe(true);
    expect(times.isha < times.nextFajr).toBe(true);
    for (const id of RAWATIB_IDS) {
      const window = rawatibWindow(id, times);
      expect(window).not.toBeNull();
      expect(window?.end.getTime()).toBeGreaterThan(window?.start.getTime() ?? 0);
    }
    // Day length to the next Fajr shrinks by ~1h on the DST day, never negative.
    const ishaWindow = rawatibWindow("isha_after", times);
    expect((ishaWindow?.end.getTime() ?? 0) - (ishaWindow?.start.getTime() ?? 0)).toBeGreaterThan(
      4 * 3_600_000,
    );
  });

  it("stays computable at high latitude in summer with a high-latitude rule (Oslo)", () => {
    const location = buildStoredLocation({
      latitude: 59.9139,
      longitude: 10.7522,
      timeZone: "Europe/Oslo",
      highLatitudeRule: "SeventhOfTheNight",
    });
    const times = rawatibDayTimes(location, new Date("2026-06-21T10:00:00Z"));
    expect(times).not.toBeNull();
    if (!times) return;
    for (const id of RAWATIB_IDS) {
      const window = rawatibWindow(id, times);
      // Either a valid window, or null ⇒ the row stays visible (never hidden by a polar edge).
      if (window) expect(window.end.getTime()).toBeGreaterThan(window.start.getTime());
      else
        expect(
          rawatibRowState(id, new Date("2026-06-21T10:00:00Z"), times, "pending", false).visible,
        ).toBe(true);
    }
  });
});

describe("nextRawatibPreferences", () => {
  const followSchool = { enabled: true, extras: [] };

  it("pins the resolved state on the first edit and toggles extras", () => {
    const next = nextRawatibPreferences(undefined, followSchool, {
      extra: "asr_before",
      on: true,
    });
    expect(next).toEqual({ enabled: true, extras: ["asr_before"] });
    expect(
      nextRawatibPreferences(next, followSchool, { extra: "asr_before", on: false }).extras,
    ).toEqual([]);
  });

  it("sets a preset and clears it back to follow the madhhab", () => {
    const pinned = nextRawatibPreferences(undefined, followSchool, { preset: 10 });
    expect(pinned.preset).toBe(10);
    expect(nextRawatibPreferences(pinned, followSchool, { preset: null })).not.toHaveProperty(
      "preset",
    );
  });

  it("turns tracking off without losing extras", () => {
    const stored = { enabled: true, extras: ["maghrib_before" as const] };
    expect(nextRawatibPreferences(stored, followSchool, { enabled: false })).toEqual({
      enabled: false,
      extras: ["maghrib_before"],
    });
  });
});

describe("rawatibRakahsDone (home card, tracker header and hub agree)", () => {
  it("sums the mu'akkadah rakahs logged, using the preset default for dhuhr_before", () => {
    const status = {
      fajr_before: "completed",
      dhuhr_before: "completed",
      isha_after: "pending",
    } as const;
    expect(rawatibRakahsDone(status, {}, 12)).toBe(6);
    expect(rawatibRakahsDone(status, {}, 10)).toBe(4);
    expect(rawatibRakahsDone(status, { dhuhr_before: 2 }, 12)).toBe(4);
  });

  it("never counts the optional extras toward the 12 / 10", () => {
    expect(
      rawatibRakahsDone({ asr_before: "completed", maghrib_before: "completed" }, {}, 12),
    ).toBe(0);
  });
});

describe("rawatib preference writes", () => {
  beforeEach(() => setPreferences());
  afterEach(resetPreferences);

  const config = { enabled: false, extras: [] as RawatibExtraPrayer[] };

  it("updateRawatibPreferences stores the next preference", async () => {
    await updateRawatibPreferences(config, { extra: "isha_before", on: true });
    expect(preferencesStore.getState().prefs.rawatib).toEqual({
      enabled: false,
      extras: ["isha_before"],
    });
  });

  it("startRawatib turns tracking on with the preset and keeps stored extras", async () => {
    await setPreferences({ rawatib: { enabled: false, extras: ["asr_before"] } });
    await startRawatib(10);
    expect(preferencesStore.getState().prefs.rawatib).toEqual({
      enabled: true,
      preset: 10,
      extras: ["asr_before"],
    });
  });

  it("startRawatib starts with no extras when nothing is stored", async () => {
    await startRawatib(12);
    expect(preferencesStore.getState().prefs.rawatib).toEqual({
      enabled: true,
      preset: 12,
      extras: [],
    });
  });

  it("setWitrQazaPreference stores an explicit choice and clears it with null", async () => {
    await setWitrQazaPreference(true);
    expect(preferencesStore.getState().prefs.witrQaza).toBe(true);
    await setWitrQazaPreference(null);
    expect(preferencesStore.getState().prefs.witrQaza).toBeUndefined();
  });
});

describe("rawatib labels", () => {
  it("picks the chip key for each position", () => {
    expect(rawatibChipKey("before")).toBe("rawatib.chip.before");
    expect(rawatibChipKey("after")).toBe("rawatib.chip.after");
  });

  it.each([
    ["asr_before", true],
    ["maghrib_before", true],
    ["isha_before", true],
    ["dhuhr_after_extra", true],
    ["fajr_before", false],
    ["dhuhr_after", false],
  ] as const)("isRawatibExtra(%s) → %s", (id, expected) => {
    expect(isRawatibExtra(id)).toBe(expected);
  });
});
