import { clampWalkMinutes } from "@munib-tracker/shared/masjid";

import {
  DEFAULT_HIGH_LATITUDE_RULE,
  DEFAULT_POLAR_METHOD,
  POLAR_METHOD_KEYS,
} from "@/lib/prayer-times";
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

describe("polar regions", () => {
  const method = def("prayer-times.polarMethod");
  const guide = def("prayer-times.polarGuide");
  const at = (iso: string) => jest.useFakeTimers({ now: new Date(iso) });
  const place = (location: Record<string, unknown>) =>
    snap({ location: { method: "MuslimWorldLeague", madhab: "shafi", ...location } });
  const tromso = { latitude: 69.6496, longitude: 18.956, source: "device" };
  const london = { latitude: 51.5074, longitude: -0.1278, source: "device" };
  const makkah = { latitude: 21.4225, longitude: 39.8262, source: "device" };

  afterEach(() => {
    jest.useRealTimers();
  });

  it("reads the stored method with the documented default and writes through the store", async () => {
    expect(method.read(snap({}))).toBe(DEFAULT_POLAR_METHOD);
    expect(DEFAULT_POLAR_METHOD).toBe("latitude45");
    expect(method.read(snap({ location: { polarMethod: "nearestDay" } }))).toBe("nearestDay");
    const set = jest
      .spyOn(locationStore.getState(), "setPolarMethod")
      .mockResolvedValue(undefined as never);
    await method.write("unavailable" as never);
    expect(set).toHaveBeenCalledWith("unavailable");
    expect(method.summary?.("nearestLatitude" as never, t)).toBe("polar.method.nearestLatitude");
    expect(method.fields).toEqual(["location.polarMethod"]);
    expect(method.sideEffects).toEqual(["refresh-prayer-times", "reschedule-reminders"]);
  });

  it("offers every method, each with a description", () => {
    const control = method.control;
    if (control.kind !== "choice") throw new Error("expected a choice");
    expect(control.options.map((option) => option.value)).toEqual([...POLAR_METHOD_KEYS]);
    for (const option of control.options) {
      expect(option.labelKey).toBe(`polar.method.${option.value}`);
      expect(option.descriptionKey).toBe(`polar.methodDesc.${option.value}`);
    }
  });

  it("shows the method only while a midnight-sun / polar-night day is today or near", () => {
    at("2026-06-19T10:00:00.000Z");
    expect(method.visibleWhen?.(place(tromso))).toBe(true);
    // 30 days before the midnight sun begins (mid-May) the row appears.
    at("2026-04-25T10:00:00.000Z");
    expect(method.visibleWhen?.(place(tromso))).toBe(true);
    at("2026-03-10T10:00:00.000Z");
    expect(method.visibleWhen?.(place(tromso))).toBe(false);
    at("2026-12-15T10:00:00.000Z");
    expect(method.visibleWhen?.(place(tromso))).toBe(true);
  });

  it("hides the method where the sun always rises and sets, and for the seeded default", () => {
    at("2026-06-19T10:00:00.000Z");
    expect(method.visibleWhen?.(place(london))).toBe(false);
    expect(method.visibleWhen?.(place(makkah))).toBe(false);
    expect(method.visibleWhen?.(place({ ...tromso, source: "default" }))).toBe(false);
  });

  it("links the guide wherever a day is affected, also by persistent twilight", () => {
    at("2026-06-19T10:00:00.000Z");
    expect(guide.control).toEqual({ kind: "link", href: "/polar-times" });
    expect(guide.visibleWhen?.(place(tromso))).toBe(true);
    // London in June: the sun sets, but twilight lasts all night.
    expect(guide.visibleWhen?.(place(london))).toBe(true);
    expect(guide.visibleWhen?.(place(makkah))).toBe(false);
    at("2026-12-15T10:00:00.000Z");
    expect(guide.visibleWhen?.(place(london))).toBe(false);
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
