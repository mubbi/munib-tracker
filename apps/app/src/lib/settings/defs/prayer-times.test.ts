import { clampWalkMinutes } from "@munib-tracker/shared/masjid";

import { DEFAULT_HIGH_LATITUDE_RULE } from "@/lib/prayer-times";
import { locationStore } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";

import { markSetupReviewed } from "../setup-checklist";
import type { AnySettingDef, SettingsSnapshot } from "../types";
import { PRAYER_TIMES_SETTINGS } from "./prayer-times";

jest.mock("../setup-checklist", () => ({ markSetupReviewed: jest.fn(async () => {}) }));

const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as never;

function def(id: string): AnySettingDef {
  const found = PRAYER_TIMES_SETTINGS.find((d) => d.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function snap(parts: {
  prefs?: Record<string, unknown>;
  location?: Record<string, unknown>;
}): SettingsSnapshot {
  return { prefs: { ...parts.prefs }, location: { ...parts.location } } as never;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe("masjid offsets", () => {
  const fajr = def("prayer-times.offset.fajr");

  it("formats on time, earlier and later", () => {
    expect(fajr.summary?.(0 as never, t)).toBe("prayerTuning.onTime");
    expect(fajr.summary?.(-5 as never, t)).toBe('prayerTuning.earlierMin:{"count":5}');
    const control = fajr.control;
    if (control.kind !== "stepper") throw new Error("expected a stepper");
    expect(control.format?.(3, t)).toBe('prayerTuning.laterMin:{"count":3}');
  });

  it("reads the slot's adjustment or 0, and clamps writes to ±20", async () => {
    expect(fajr.read(snap({ location: { prayerAdjustments: { fajr: 4 } } }))).toBe(4);
    expect(fajr.read(snap({}))).toBe(0);
    const set = jest
      .spyOn(locationStore.getState(), "setPrayerAdjustment")
      .mockResolvedValue(undefined as never);
    await fajr.write(45 as never);
    await fajr.write(-45 as never);
    expect(set.mock.calls).toEqual([
      ["fajr", 20],
      ["fajr", -20],
    ]);
  });
});

describe("location rows", () => {
  it("reads label, method and Asr school from the location snapshot", () => {
    const s = snap({ location: { label: "Lahore", method: "Karachi", madhab: "hanafi" } });
    expect(def("prayer-times.location").read(s)).toBe("Lahore");
    expect(def("prayer-times.location").summary?.("Lahore" as never, t)).toBe("Lahore");
    expect(def("prayer-times.method").read(s)).toBe("Karachi");
    expect(def("prayer-times.asr").read(s)).toBe("hanafi");
  });

  it("writes the Asr school to the location store", async () => {
    const set = jest
      .spyOn(locationStore.getState(), "setMadhab")
      .mockResolvedValue(undefined as never);
    await def("prayer-times.asr").write("hanafi" as never);
    expect(set).toHaveBeenCalledWith("hanafi");
  });
});

describe("calculation rows", () => {
  it("summarises Asr for both schools", () => {
    const asr = def("prayer-times.asr");
    expect(asr.summary?.("hanafi" as never, t)).toBe("location.madhabHanafi");
    expect(asr.summary?.("shafi" as never, t)).toBe("location.madhabShafi");
  });

  it("sets the method then marks it reviewed", async () => {
    const setMethod = jest
      .spyOn(locationStore.getState(), "setMethod")
      .mockResolvedValue(undefined as never);
    const method = def("prayer-times.method");
    await method.write("Karachi" as never);
    expect(setMethod).toHaveBeenCalledWith("Karachi");
    expect(markSetupReviewed).toHaveBeenCalledWith("method");
    expect(method.summary?.("Karachi" as never, t)).toBe("location.methods.Karachi");
  });

  it("reads the high-latitude rule with a default and writes it to the location store", async () => {
    const rule = def("prayer-times.highLatitudeRule");
    expect(rule.read(snap({}))).toBe(DEFAULT_HIGH_LATITUDE_RULE);
    expect(rule.read(snap({ location: { highLatitudeRule: "seventh_of_night" } }))).toBe(
      "seventh_of_night",
    );
    const set = jest
      .spyOn(locationStore.getState(), "setHighLatitudeRule")
      .mockResolvedValue(undefined as never);
    await rule.write("twilight_angle" as never);
    expect(set).toHaveBeenCalledWith("twilight_angle");
    expect(rule.summary?.("twilight_angle" as never, t)).toBe("prayerTuning.rule.twilight_angle");
  });
});

describe("home masjid", () => {
  const home = def("prayer-times.homeMasjid");

  it("reads the masjid name, an empty name, or null when none is chosen", () => {
    expect(home.read(snap({ prefs: { homeMasjid: { name: "Al-Noor" } } }))).toBe("Al-Noor");
    expect(home.read(snap({ prefs: { homeMasjid: {} } }))).toBe("");
    expect(home.read(snap({}))).toBeNull();
  });

  it("summarises none, unnamed and a named masjid", () => {
    expect(home.summary?.(null as never, t)).toBe("masjids.settings.none");
    expect(home.summary?.("" as never, t)).toBe("masjids.unnamed");
    expect(home.summary?.("Al-Noor" as never, t)).toBe("Al-Noor");
  });

  it("enables the times and walk rows only with a home masjid", () => {
    for (const id of ["prayer-times.homeMasjidTimes", "prayer-times.masjidWalkMinutes"]) {
      const d = def(id);
      expect(d.enabledWhen?.(snap({ prefs: { homeMasjid: { name: "x" } } }))).toBe(true);
      expect(d.enabledWhen?.(snap({}))).toBe(false);
    }
  });

  it("clamps walk minutes on read and write", async () => {
    const walk = def("prayer-times.masjidWalkMinutes");
    expect(walk.read(snap({ prefs: { masjidWalkMinutes: 9999 } }))).toBe(clampWalkMinutes(9999));
    const update = jest.spyOn(preferencesStore.getState(), "update").mockResolvedValue(undefined);
    await walk.write(9999 as never);
    expect(update).toHaveBeenCalledWith({ masjidWalkMinutes: clampWalkMinutes(9999) });
    expect(walk.summary?.(10 as never, t)).toBe('masjids.settings.minutes:{"minutes":10}');
    if (walk.control.kind !== "stepper") throw new Error("expected a stepper");
    expect(walk.control.format?.(15, t)).toBe('masjids.settings.minutes:{"minutes":15}');
  });
});
