import { DEFAULT_NOTIFICATION_PREFERENCES } from "@munib-tracker/shared/constants";
import type { UserPreferences } from "@munib-tracker/shared/types";
import {
  CalculationMethod,
  Coordinates,
  HighLatitudeRule,
  PolarCircleResolution,
  PrayerTimes,
} from "adhan";

import { buildWidgetSnapshot } from "@/lib/appSurfaces/widgets/buildWidgetSnapshot";
import { autoQazaWindows } from "@/lib/auto-qaza/rules";
import {
  computeLocationAstronomicalTimes,
  computeLocationPrayerTimes,
  DEFAULT_LOCATION,
  locationCalcExtras,
} from "@/lib/location";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { pushPrayerReminders } from "@/lib/notifications/prayer-reminders";
import {
  classifyPolarDay,
  locationPolarMethod,
  locationPolarOutlook,
  type PolarDayKind,
  polarMethodPreviews,
  polarOutlook,
} from "@/lib/polar-times";
import {
  buildDailySchedule,
  buildPrayerTimeMap,
  computePrayerTimes,
  DEFAULT_POLAR_METHOD,
  estimatedSlotsOf,
  hasCompletePrayerDay,
  hasEstimatedTimes,
  isValidPrayerTime,
  nextPrayer,
  POLAR_METHOD_KEYS,
  type PolarMethodKey,
  PRAYER_SLOT_ORDER,
  type PrayerSlotId,
} from "@/lib/prayer-times";
import { getRamadanInfo } from "@/lib/ramadan";
import {
  MAKKAH_SET,
  MIDNIGHT_SUN_NOON,
  POLAR_NIGHT_NOON,
  TROMSO,
  tromsoWith,
} from "@/test-support/fixtures/high-latitude";

/**
 * Polar regions: detection, each estimation method against `adhan` itself, and
 * the `estimated` flag reaching every consumer. Sources for the methods:
 * `docs/proofs/polar-salah-times.md`. Dates are local-day anchors (the suite
 * runs in the host time zone; the places below are far from any date line
 * effect at noon).
 */

const day = (year: number, month: number, date: number) => new Date(year, month - 1, date, 12);

/** 13:30 in Tromsø on 19 June 2026: after Dhuhr (the one time that is its own), before Asr. */
const AFTER_DHUHR = new Date("2026-06-19T11:30:00.000Z");

const TROMSO_COORDS = { latitude: TROMSO.latitude, longitude: TROMSO.longitude };
const LONGYEARBYEN = { latitude: 78.2232, longitude: 15.6267 };
/** McMurdo Station, Antarctica: the southern-hemisphere polar station. */
const MCMURDO = { latitude: -77.8463, longitude: 166.6682 };
const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const STOCKHOLM = { latitude: 59.3293, longitude: 18.0686 };
const EDINBURGH = { latitude: 55.9533, longitude: -3.1883 };
const MAKKAH = { latitude: MAKKAH_SET.latitude, longitude: MAKKAH_SET.longitude };

const kindOf = (coords: { latitude: number; longitude: number }, date: Date): PolarDayKind =>
  classifyPolarDay(coords, date).kind;

/** `adhan` called directly, with the app's default method and its latitude-aware rule. */
function adhanTimes(
  coords: { latitude: number; longitude: number },
  date: Date,
  resolution: (typeof PolarCircleResolution)[keyof typeof PolarCircleResolution],
): PrayerTimes {
  const coordinates = new Coordinates(coords.latitude, coords.longitude);
  const params = CalculationMethod.MuslimWorldLeague();
  params.highLatitudeRule = HighLatitudeRule.recommended(coordinates);
  params.polarCircleResolution = resolution;
  return new PrayerTimes(coordinates, date, params);
}

const instants = (times: PrayerTimes) => PRAYER_SLOT_ORDER.map((id) => times[id].getTime());

const estimate = (
  coords: { latitude: number; longitude: number },
  date: Date,
  polarMethod: PolarMethodKey,
) => computePrayerTimes(coords, date, undefined, undefined, { polarMethod });

describe("detection", () => {
  it("Tromsø, midsummer: midnight sun — no Fajr, sunrise, Maghrib or Isha", () => {
    const polar = classifyPolarDay(TROMSO_COORDS, day(2026, 6, 19));
    expect(polar.kind).toBe("midnightSun");
    expect(polar.missing).toEqual(["fajr", "sunrise", "maghrib", "isha"]);
  });

  it("Tromsø, midwinter: polar night — no sunrise, no Maghrib, no sun to read Asr from", () => {
    const polar = classifyPolarDay(TROMSO_COORDS, day(2026, 12, 15));
    expect(polar.kind).toBe("polarNight");
    expect(polar.missing).toEqual(["sunrise", "asr", "maghrib"]);
  });

  it("Tromsø, the weeks beside the midnight sun: persistent twilight, not midnight sun", () => {
    // The sun sets, but never far enough for twilight to end.
    for (const date of [day(2026, 5, 5), day(2026, 5, 12), day(2026, 8, 1), day(2026, 8, 10)]) {
      const polar = classifyPolarDay(TROMSO_COORDS, date);
      expect({ date: date.toDateString(), kind: polar.kind }).toEqual({
        date: date.toDateString(),
        kind: "noTrueNight",
      });
      expect(polar.missing).toEqual([]);
      expect(polar.twilightAbsent).toEqual({ fajr: true, isha: true });
    }
  });

  it("Tromsø, the days beside the polar night: the sun is too low to place Asr", () => {
    // `adhan`'s shadow Asr lands before Dhuhr here; it is reported as missing.
    const polar = classifyPolarDay(TROMSO_COORDS, day(2026, 11, 20));
    expect(polar.kind).toBe("polarNight");
    expect(polar.missing).toEqual(["asr"]);
  });

  it("Tromsø at the equinoxes: a normal day", () => {
    expect(kindOf(TROMSO_COORDS, day(2026, 3, 20))).toBe("normal");
    expect(kindOf(TROMSO_COORDS, day(2026, 9, 23))).toBe("normal");
  });

  it.each([
    ["London (51.5°N)", LONDON],
    ["Edinburgh (56°N)", EDINBURGH],
    ["Stockholm (59.3°N)", STOCKHOLM],
  ])("%s, June: the sun sets but there is no true night (Isha / Fajr sign absent)", (_name, at) => {
    const polar = classifyPolarDay(at, day(2026, 6, 21));
    expect(polar.kind).toBe("noTrueNight");
    expect(polar.twilightAbsent).toEqual({ fajr: true, isha: true });
    // Nothing is missing: the existing high-latitude rule places Fajr and Isha.
    expect(polar.missing).toEqual([]);
  });

  it.each([
    ["London", LONDON],
    ["Edinburgh", EDINBURGH],
    ["Stockholm", STOCKHOLM],
  ])("%s in winter and at the equinox: normal", (_name, at) => {
    expect(kindOf(at, day(2026, 12, 21))).toBe("normal");
    expect(kindOf(at, day(2026, 3, 20))).toBe("normal");
  });

  it("a method with a fixed Isha interval never reports the Isha sign as absent", () => {
    const polar = classifyPolarDay(LONDON, day(2026, 6, 21), "UmmAlQura");
    expect(polar.twilightAbsent).toEqual({ fajr: true, isha: false });
    expect(polar.kind).toBe("noTrueNight");
  });

  it("southern hemisphere (McMurdo): midnight sun in December, polar night in June", () => {
    expect(kindOf(MCMURDO, day(2026, 12, 21))).toBe("midnightSun");
    expect(kindOf(MCMURDO, day(2026, 6, 21))).toBe("polarNight");
    // At 78°S even the equinox has a sunset but no true night; mid-April has both.
    expect(kindOf(MCMURDO, day(2026, 3, 20))).toBe("noTrueNight");
    expect(kindOf(MCMURDO, day(2026, 4, 12))).toBe("normal");
  });

  it("control: Makkah is normal on every sampled day of the year", () => {
    for (let month = 1; month <= 12; month += 1) {
      const polar = classifyPolarDay(MAKKAH, day(2026, month, 15));
      expect(polar).toEqual({
        kind: "normal",
        missing: [],
        twilightAbsent: { fajr: false, isha: false },
      });
    }
  });

  it("looks 30 days ahead for the setting and the guide", () => {
    // Late April: twilight is already persistent, the midnight sun is ~3 weeks away.
    const spring = polarOutlook(TROMSO_COORDS, day(2026, 4, 25));
    expect(spring.today.kind).toBe("noTrueNight");
    expect(spring.polarDaysAhead).toBe(true);
    expect(spring.affectedDaysAhead).toBe(true);

    const march = polarOutlook(TROMSO_COORDS, day(2026, 3, 10));
    expect(march.polarDaysAhead).toBe(false);

    const london = polarOutlook(LONDON, day(2026, 6, 21));
    expect(london.polarDaysAhead).toBe(false);
    expect(london.affectedDaysAhead).toBe(true);

    const makkah = locationPolarOutlook(MAKKAH_SET, day(2026, 6, 21));
    expect(makkah).toEqual({
      today: { kind: "normal", missing: [], twilightAbsent: { fajr: false, isha: false } },
      polarDaysAhead: false,
      affectedDaysAhead: false,
    });
  });

  it("an unknown method key falls back to the default method's twilight angles", () => {
    const unknown = classifyPolarDay(LONDON, day(2026, 6, 21), "NoSuchMethod" as never);
    expect(unknown).toEqual(classifyPolarDay(LONDON, day(2026, 6, 21), "MuslimWorldLeague"));
    expect(unknown.twilightAbsent).toEqual({ fajr: true, isha: true });
  });

  it("the eve of the midnight sun under a method that still gives every time: no true night", () => {
    // McMurdo, 22 October: the sun sets, but tomorrow it never rises again, so
    // there is no night to hold a twilight sign. The Moonsighting Committee's
    // seasonal Fajr / Isha keep the day complete (south of -55° `adhan` does not
    // switch them to a share of the night), so nothing is missing or estimated —
    // but the day is not a normal one.
    const polar = classifyPolarDay(MCMURDO, day(2026, 10, 22), "MoonsightingCommittee");
    expect(polar.missing).toEqual([]);
    expect(polar.kind).toBe("noTrueNight");
    expect(polar.twilightAbsent).toEqual({ fajr: true, isha: true });
    expect(classifyPolarDay(MCMURDO, day(2026, 10, 23), "MoonsightingCommittee").kind).toBe(
      "midnightSun",
    );
  });

  describe.each([
    // Spring into the midnight sun, in each hemisphere.
    ["McMurdo, 1 September – 31 October", MCMURDO, day(2026, 9, 1), 61],
    ["Tromsø, 1 April – 25 May", TROMSO_COORDS, day(2026, 4, 1), 55],
  ] as const)(
    "%s: the kind does not hang on the method's own adjustments",
    (_name, at, from, days) => {
      const kinds = (method: "MoonsightingCommittee" | "Karachi" | "MuslimWorldLeague") =>
        Array.from({ length: days }, (_, offset) => {
          const date = new Date(from);
          date.setDate(date.getDate() + offset);
          return { date, polar: classifyPolarDay(at, date, method) };
        });

      it("Moonsighting Committee and Karachi (the same 18° / 18° twilight) agree day by day", () => {
        const moonsighting = kinds("MoonsightingCommittee");
        const karachi = kinds("Karachi");
        for (const [index, { date, polar }] of moonsighting.entries()) {
          const other = karachi[index]?.polar.kind;
          // The one allowed difference: a day the Moonsighting method still fills
          // in completely is "no true night" where Karachi has a time missing.
          const expected =
            other === "midnightSun" && polar.missing.length === 0 ? "noTrueNight" : other;
          expect({ date: date.toDateString(), kind: polar.kind }).toEqual({
            date: date.toDateString(),
            kind: expected,
          });
        }
      });

      it.each(["MoonsightingCommittee", "Karachi", "MuslimWorldLeague"] as const)(
        "%s: normal → no true night → midnight sun, never back to normal",
        (method) => {
          const order = { normal: 0, noTrueNight: 1, midnightSun: 2, polarNight: 3 } as const;
          const sequence = kinds(method).map(({ polar }) => polar.kind);
          expect(sequence).not.toContain("polarNight");
          expect(sequence[0]).not.toBe("midnightSun");
          expect(sequence[sequence.length - 1]).toBe("midnightSun");
          for (const [index, kind] of sequence.entries()) {
            const previous = sequence[index - 1];
            if (previous !== undefined) expect(order[kind]).toBeGreaterThanOrEqual(order[previous]);
          }
        },
      );

      it("the displayed times stay the selected method's own on every day that is not estimated", () => {
        for (const { date, polar } of kinds("MoonsightingCommittee")) {
          if (polar.kind === "midnightSun") continue;
          const coordinates = new Coordinates(at.latitude, at.longitude);
          const params = CalculationMethod.MoonsightingCommittee();
          params.highLatitudeRule = HighLatitudeRule.recommended(coordinates);
          const direct = new PrayerTimes(coordinates, date, params);
          const shown = computePrayerTimes(at, date, "MoonsightingCommittee", undefined, {
            polarMethod: "latitude45",
          });
          expect(instants(shown)).toEqual(instants(direct));
          expect(hasEstimatedTimes(shown)).toBe(false);
        }
      });
    },
  );

  it("remembers an outlook per place and day, and starts over once the memory is full", () => {
    const first = polarOutlook(MAKKAH, day(2026, 1, 10));
    expect(polarOutlook(MAKKAH, day(2026, 1, 10))).toBe(first);

    // More distinct places than the memory holds.
    for (let step = 1; step <= 40; step += 1) {
      polarOutlook({ ...MAKKAH, longitude: MAKKAH.longitude + step / 100 }, day(2026, 1, 10));
    }
    const again = polarOutlook(MAKKAH, day(2026, 1, 10));
    expect(again).not.toBe(first);
    expect(again).toEqual(first);
  });
});

describe("no true night is already covered by the high-latitude rule", () => {
  it.each([
    ["London", LONDON],
    ["Stockholm", STOCKHOLM],
    ["Tromsø, early May", TROMSO_COORDS],
  ])("%s: every time is computed, in order, and none is a polar estimate", (name, at) => {
    const date = name.startsWith("Tromsø") ? day(2026, 5, 5) : day(2026, 6, 21);
    for (const polarMethod of POLAR_METHOD_KEYS) {
      const times = computePrayerTimes(at, date, undefined, undefined, { polarMethod });
      expect(hasCompletePrayerDay(times)).toBe(true);
      expect(hasEstimatedTimes(times)).toBe(false);
      // Identical to `adhan` with no polar resolution at all.
      expect(instants(times)).toEqual(
        instants(adhanTimes(at, date, PolarCircleResolution.Unresolved)),
      );
    }
  });
});

describe("estimation methods against adhan", () => {
  const SUMMER: Array<[string, { latitude: number; longitude: number }, Date]> = [
    ["Tromsø, 19 June", TROMSO_COORDS, day(2026, 6, 19)],
    ["Longyearbyen, 21 June", LONGYEARBYEN, day(2026, 6, 21)],
    ["McMurdo, 21 December", MCMURDO, day(2026, 12, 21)],
  ];

  it.each(SUMMER)("%s — unavailable is adhan with no resolution", (_name, at, date) => {
    const times = estimate(at, date, "unavailable");
    const direct = adhanTimes(at, date, PolarCircleResolution.Unresolved);
    for (const id of PRAYER_SLOT_ORDER) {
      expect(isValidPrayerTime(times[id])).toBe(isValidPrayerTime(direct[id]));
      if (isValidPrayerTime(direct[id])) expect(times[id].getTime()).toBe(direct[id].getTime());
    }
    expect(hasEstimatedTimes(times)).toBe(false);
    // No extras at all is the same as "unavailable".
    expect(instants(computePrayerTimes(at, date))).toEqual(instants(times));
  });

  it.each(SUMMER)("%s — nearest day is adhan's AqrabYaum", (_name, at, date) => {
    const times = estimate(at, date, "nearestDay");
    expect(instants(times)).toEqual(
      instants(adhanTimes(at, date, PolarCircleResolution.AqrabYaum)),
    );
    expect(hasCompletePrayerDay(times)).toBe(true);
  });

  it.each(SUMMER)("%s — nearest latitude is adhan's AqrabBalad", (_name, at, date) => {
    const times = estimate(at, date, "nearestLatitude");
    expect(instants(times)).toEqual(
      instants(adhanTimes(at, date, PolarCircleResolution.AqrabBalad)),
    );
    expect(hasCompletePrayerDay(times)).toBe(true);
  });

  it.each([
    ...SUMMER,
    ["Tromsø, 15 December", TROMSO_COORDS, day(2026, 12, 15)] as const,
    ["McMurdo, 21 June", MCMURDO, day(2026, 6, 21)] as const,
  ])("%s — latitude 45° is adhan at 45° on the same meridian", (_name, at, date) => {
    const times = estimate(at, date, "latitude45");
    const reference = { latitude: at.latitude < 0 ? -45 : 45, longitude: at.longitude };
    expect(instants(times)).toEqual(
      instants(adhanTimes(reference, date, PolarCircleResolution.Unresolved)),
    );
    expect(hasCompletePrayerDay(times)).toBe(true);
  });

  it("polar night: every method gives a complete, ordered day (adhan's own resolvers do not)", () => {
    const date = day(2026, 12, 15);
    // Why the app searches for a complete day itself: at the nearest day / latitude
    // `adhan` stops at, its shadow Asr falls before Dhuhr.
    for (const resolution of [PolarCircleResolution.AqrabYaum, PolarCircleResolution.AqrabBalad]) {
      const direct = adhanTimes(TROMSO_COORDS, date, resolution);
      expect(direct.asr.getTime()).toBeLessThan(direct.dhuhr.getTime());
    }
    for (const polarMethod of ["latitude45", "nearestLatitude", "nearestDay"] as const) {
      const times = estimate(TROMSO_COORDS, date, polarMethod);
      expect({ polarMethod, complete: hasCompletePrayerDay(times) }).toEqual({
        polarMethod,
        complete: true,
      });
      // The times are read on the requested day, whatever day they were taken from.
      for (const id of PRAYER_SLOT_ORDER) {
        const hours = (times[id].getTime() - date.getTime()) / 3_600_000;
        expect(Math.abs(hours)).toBeLessThan(24);
      }
    }
  });

  it("nearest day takes a real day's times at the same place", () => {
    const date = day(2026, 12, 15);
    const times = estimate(TROMSO_COORDS, date, "nearestDay");
    // Some day within half a year has exactly these clock times (shifted by whole days).
    let found = false;
    for (let offset = -60; offset <= 60 && !found; offset += 1) {
      if (offset === 0) continue;
      const other = new Date(date);
      other.setDate(other.getDate() + offset);
      const real = computePrayerTimes(TROMSO_COORDS, other);
      if (!hasCompletePrayerDay(real)) continue;
      const shift = times.dhuhr.getTime() - real.dhuhr.getTime();
      found =
        shift % 86_400_000 === 0 &&
        PRAYER_SLOT_ORDER.every((id) => times[id].getTime() - real[id].getTime() === shift);
    }
    expect(found).toBe(true);
  });

  it("nearest latitude moves toward the equator in the southern hemisphere too", () => {
    const times = estimate(MCMURDO, day(2026, 6, 21), "nearestLatitude");
    expect(hasCompletePrayerDay(times)).toBe(true);
  });

  it("a normal day is left alone by every method", () => {
    for (const at of [MAKKAH, TROMSO_COORDS]) {
      const date = day(2026, 3, 20);
      const plain = instants(computePrayerTimes(at, date));
      for (const polarMethod of POLAR_METHOD_KEYS) {
        const times = estimate(at, date, polarMethod);
        expect(instants(times)).toEqual(plain);
        expect(hasEstimatedTimes(times)).toBe(false);
      }
    }
  });

  it("keeps the user's method, Asr madhab and offsets inside the estimate", () => {
    const date = day(2026, 6, 19);
    const base = computePrayerTimes(TROMSO_COORDS, date, "Karachi", "hanafi", {
      polarMethod: "latitude45",
    });
    const shifted = computePrayerTimes(TROMSO_COORDS, date, "Karachi", "hanafi", {
      polarMethod: "latitude45",
      adjustments: { maghrib: 5 },
    });
    expect(shifted.maghrib.getTime() - base.maghrib.getTime()).toBe(5 * 60_000);
    const shafi = computePrayerTimes(TROMSO_COORDS, date, "Karachi", "shafi", {
      polarMethod: "latitude45",
    });
    expect(base.asr.getTime()).toBeGreaterThan(shafi.asr.getTime());
  });
});

describe("the estimated flag", () => {
  const set = (times: PrayerTimes) => [...estimatedSlotsOf(times)].sort();
  const ALL_BUT_DHUHR: PrayerSlotId[] = ["asr", "fajr", "isha", "maghrib", "sunrise"];

  it("the default for a stored location is latitude 45°", () => {
    expect(DEFAULT_POLAR_METHOD).toBe("latitude45");
    expect(locationPolarMethod(DEFAULT_LOCATION)).toBe("latitude45");
    expect(locationCalcExtras({ ...TROMSO, polarMethod: undefined }).polarMethod).toBe(
      "latitude45",
    );
  });

  it("marks every time that is not the place's own (Dhuhr on the same meridian is real)", () => {
    const date = day(2026, 6, 19);
    expect(set(estimate(TROMSO_COORDS, date, "latitude45"))).toEqual(ALL_BUT_DHUHR);
    expect(set(estimate(TROMSO_COORDS, date, "nearestLatitude"))).toEqual(ALL_BUT_DHUHR);
    // Another day's solar noon differs by minutes: Dhuhr is an estimate as well.
    expect(set(estimate(TROMSO_COORDS, date, "nearestDay"))).toEqual([
      "asr",
      "dhuhr",
      "fajr",
      "isha",
      "maghrib",
      "sunrise",
    ]);
    expect(set(estimate(TROMSO_COORDS, date, "unavailable"))).toEqual([]);
  });

  it("the sky is still drawn from the real sun", () => {
    const location = tromsoWith("latitude45");
    const anchor = day(2026, 6, 19);
    expect(isValidPrayerTime(computeLocationPrayerTimes(location, anchor).maghrib)).toBe(true);
    expect(isValidPrayerTime(computeLocationAstronomicalTimes(location, anchor).maghrib)).toBe(
      false,
    );
  });

  describe.each([["latitude45"], ["nearestLatitude"], ["nearestDay"]] as const)(
    "consumers under %s",
    (polarMethod) => {
      const location = tromsoWith(polarMethod);
      const coords = TROMSO_COORDS;
      const extras = locationCalcExtras(location);

      it("next Salah (home hero countdown)", () => {
        const next = nextPrayer(
          coords,
          AFTER_DHUHR,
          location.method,
          location.madhab,
          location.timeZone,
          extras,
        );
        expect(Number.isFinite(next.date.getTime())).toBe(true);
        // After Dhuhr the next marker is Asr, an estimate.
        expect(next.id).toBe("asr");
        expect(next.estimated).toBe(true);
      });

      it("daily schedule (schedule card), including the sunnah times derived from estimates", () => {
        const schedule = buildDailySchedule(
          coords,
          MIDNIGHT_SUN_NOON,
          location.method,
          location.madhab,
          location.timeZone,
          extras,
        );
        const flagged = Object.fromEntries(schedule.map((e) => [e.id, e.estimated === true]));
        expect(flagged).toMatchObject({
          fajr: true,
          sunrise: true,
          asr: true,
          maghrib: true,
          isha: true,
          witr: true,
          ishraq: true,
          duha: true,
          tahajjud: true,
          tahiyyatul_masjid: false,
        });
        expect(flagged.dhuhr).toBe(polarMethod === "nearestDay");
        for (const entry of schedule) {
          if (entry.at) expect(Number.isFinite(entry.at.getTime())).toBe(true);
        }
      });

      it("tracker time map: estimated times carry the ≈ mark", () => {
        const map = buildPrayerTimeMap(
          coords,
          MIDNIGHT_SUN_NOON,
          location.method,
          location.madhab,
          "Any time",
          "24",
          location.timeZone,
          extras,
        );
        for (const id of ["fajr", "asr", "maghrib", "isha", "witr", "fajr_before"] as const) {
          expect(map[id]).toMatch(/^≈\d{1,2}:\d{2}$/);
        }
        if (polarMethod !== "nearestDay") expect(map.dhuhr).toMatch(/^\d{1,2}:\d{2}$/);
        expect(map.tahiyyatul_masjid).toBe("Any time");
      });

      it("widget / watch / Live Activity snapshot", () => {
        const t = (_key: string, fallback: string, options?: Record<string, unknown>) =>
          fallback.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name] ?? ""));
        const snapshot = buildWidgetSnapshot({
          location,
          locationDenied: false,
          locale: "en",
          translationLocale: "en",
          calendar: "hijri",
          timeFormat: "24",
          theme: { isDark: false, primaryColor: "#059669", followsSystem: true },
          salahCompleted: 0,
          salahTotal: 5,
          prayerStatus: {},
          streakDays: 0,
          qazaRemaining: 0,
          qazaCompletedToday: 0,
          qazaTargetToday: 0,
          khatmPlan: null,
          khatmAyahsRead: 0,
          tasbeehToday: null,
          fridayChecklistDone: {},
          t: t as Parameters<typeof buildWidgetSnapshot>[0]["t"],
          now: AFTER_DHUHR,
        });

        const rows = Object.fromEntries(snapshot.schedule.rows.map((row) => [row.id, row]));
        for (const id of ["fajr", "asr", "maghrib", "isha"]) {
          expect(rows[id]?.estimated).toBe(true);
          // The string every native surface prints carries the mark; the instant is real.
          expect(rows[id]?.time).toMatch(/^≈/);
          expect(rows[id]?.atMs).toBeGreaterThan(0);
        }
        expect(snapshot.schedule.tomorrowRows.every((row) => row.atMs > 0)).toBe(true);

        // The next Salah after Tromsø's noon is an estimated Asr.
        expect(snapshot.nextPrayer.estimated).toBe(true);
        expect(snapshot.nextPrayer.prayerTime).toMatch(/^≈/);
        expect(snapshot.nextPrayer.prayerTimeLabel).toContain("≈");
        expect(snapshot.nextPrayer.lockScreenLine).toContain("≈");
        expect(snapshot.nextPrayer.accessibilityLabel).toContain("(estimated)");
        expect(snapshot.nextPrayer.accessibilityLabel).not.toContain("≈");
        expect(snapshot.nextPrayer.prayerId).toBe("asr");
        expect(snapshot.nextPrayer.targetTimeMs).toBeGreaterThan(AFTER_DHUHR.getTime());

        // Suhoor / iftar follow the same method.
        expect(snapshot.ramadan.suhoorTime).toMatch(/^≈/);
        expect(snapshot.ramadan.iftarTime).toMatch(/^≈/);
      });

      it("Ramadan suhoor / iftar", () => {
        const info = getRamadanInfo(location, MIDNIGHT_SUN_NOON);
        expect(info.suhoorEnds).not.toBeNull();
        expect(info.iftar).not.toBeNull();
        expect(info.suhoorEstimated).toBe(true);
        expect(info.iftarEstimated).toBe(true);
      });

      it("Salah reminders are armed and say they are estimated", () => {
        const prefs = {
          locale: "en",
          notificationPrefs: {
            ...DEFAULT_NOTIFICATION_PREFERENCES,
            masterEnabled: true,
            prayer: true,
          },
          prayerAlerts: {},
        } as unknown as UserPreferences;
        const reminders: BuiltReminder[] = [];
        pushPrayerReminders(reminders, prefs, location, MIDNIGHT_SUN_NOON, 0);
        const fard = reminders.filter((r) => r.id.startsWith("prayer:") && r.prayerId);
        expect(fard.map((r) => r.prayerId).sort()).toEqual([
          "asr",
          "dhuhr",
          "fajr",
          "isha",
          "maghrib",
        ]);
        for (const reminder of fard) {
          expect(Number.isFinite(reminder.fireAt.getTime())).toBe(true);
          const estimated = reminder.prayerId !== "dhuhr" || polarMethod === "nearestDay";
          expect({
            id: reminder.prayerId,
            estimated: reminder.title.includes("(estimated)"),
          }).toEqual({ id: reminder.prayerId, estimated });
        }
      });

      it("auto-Qaza never judges a Salah on an estimated time", () => {
        // Deep in the midnight sun and deep in the polar night.
        expect(
          autoQazaWindows(
            location,
            new Date("2026-06-15T00:00:00.000Z"),
            new Date("2026-06-22T00:00:00.000Z"),
            {
              witr: true,
            },
          ),
        ).toEqual([]);
        expect(
          autoQazaWindows(
            location,
            new Date("2026-12-10T00:00:00.000Z"),
            new Date("2026-12-17T00:00:00.000Z"),
            {
              witr: true,
            },
          ),
        ).toEqual([]);
      });
    },
  );

  it("auto-Qaza: only days whose every time really occurs are judged, across the season edge", () => {
    for (const polarMethod of POLAR_METHOD_KEYS) {
      const location = tromsoWith(polarMethod);
      // 8–24 May: the midnight sun begins around the 18th.
      const from = new Date("2026-05-08T00:00:00.000Z");
      const to = new Date("2026-05-24T00:00:00.000Z");
      const windows = autoQazaWindows(location, from, to, { witr: true });
      expect(windows.length).toBeGreaterThan(0);
      for (const window of windows) {
        const anchor = new Date(`${window.date}T12:00:00`);
        const times = computeLocationPrayerTimes(location, anchor);
        const next = new Date(anchor);
        next.setDate(next.getDate() + 1);
        expect({
          polarMethod,
          date: window.date,
          complete: hasCompletePrayerDay(computeLocationAstronomicalTimes(location, anchor)),
          estimated: hasEstimatedTimes(times),
          nextEstimated: hasEstimatedTimes(computeLocationPrayerTimes(location, next)),
        }).toEqual({
          polarMethod,
          date: window.date,
          complete: true,
          estimated: false,
          nextEstimated: false,
        });
      }
    }
  });

  it("auto-Qaza: the low-sun days beside the polar night are not judged either", () => {
    for (const polarMethod of POLAR_METHOD_KEYS) {
      const windows = autoQazaWindows(
        tromsoWith(polarMethod),
        new Date("2026-11-18T00:00:00.000Z"),
        new Date("2026-11-24T00:00:00.000Z"),
      );
      expect({ polarMethod, windows }).toEqual({ polarMethod, windows: [] });
    }
  });

  it("control: Makkah has no estimated time anywhere and keeps every auto-Qaza window", () => {
    const times = computeLocationPrayerTimes(MAKKAH_SET, day(2026, 6, 19));
    expect(hasEstimatedTimes(times)).toBe(false);
    const info = getRamadanInfo(MAKKAH_SET, MIDNIGHT_SUN_NOON);
    expect(info.suhoorEstimated).toBe(false);
    expect(info.iftarEstimated).toBe(false);
    const windows = autoQazaWindows(
      MAKKAH_SET,
      new Date("2026-06-18T00:00:00.000Z"),
      new Date("2026-06-19T00:00:00.000Z"),
    );
    expect(new Set(windows.map((w) => w.prayerId))).toEqual(
      new Set(["fajr", "dhuhr", "asr", "maghrib", "isha"]),
    );
  });
});

describe("the guide's per-method previews", () => {
  it("lists every method with the day's six markers, differing only on an affected day", () => {
    const previews = polarMethodPreviews(TROMSO, day(2026, 6, 19));
    expect(previews.map((p) => p.method)).toEqual([...POLAR_METHOD_KEYS]);
    for (const preview of previews) {
      expect(preview.slots.map((slot) => slot.id)).toEqual([...PRAYER_SLOT_ORDER]);
      const allOccur = preview.slots.every((slot) => isValidPrayerTime(slot.date));
      expect(allOccur).toBe(preview.method !== "unavailable");
    }

    const normal = polarMethodPreviews(TROMSO, day(2026, 3, 20));
    const first = normal[0]?.slots.map((slot) => slot.date.getTime());
    for (const preview of normal) {
      expect(preview.slots.map((slot) => slot.date.getTime())).toEqual(first);
      expect(preview.slots.some((slot) => slot.estimated)).toBe(false);
    }
  });

  it("polar night previews", () => {
    const previews = polarMethodPreviews(TROMSO, POLAR_NIGHT_NOON);
    const unavailable = previews.find((p) => p.method === "unavailable");
    expect(
      unavailable?.slots.filter((slot) => !isValidPrayerTime(slot.date)).map((slot) => slot.id),
    ).toEqual(["sunrise", "asr", "maghrib"]);
  });
});
