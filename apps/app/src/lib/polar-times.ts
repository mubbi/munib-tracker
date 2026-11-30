import {
  CalculationMethod,
  CalculationParameters,
  Coordinates,
  HighLatitudeRule,
  PrayerTimes,
} from "adhan";

import { computeLocationPrayerTimes, type StoredLocation } from "./location";
import {
  type CalculationMethodKey,
  type Coords,
  computePrayerTimes,
  DEFAULT_CALCULATION_METHOD,
  DEFAULT_MADHAB,
  DEFAULT_POLAR_METHOD,
  hasCompletePrayerDay,
  inSummerHalf,
  isValidPrayerTime,
  type MadhabKey,
  POLAR_METHOD_KEYS,
  type PolarMethodKey,
  PRAYER_SLOT_ORDER,
  type PrayerSlot,
  type PrayerSlotId,
  prayerSlots,
} from "./prayer-times";
import { shiftPrayerDay } from "./time";

/**
 * Polar-region days: what happens to the Salah times at a place on a date.
 * Pure — every time comes from `adhan`; nothing here computes the sun itself.
 * Sources for the rulings the app shows next to these days:
 * `docs/proofs/polar-salah-times.md`.
 */

/**
 * - `normal` — every time occurs and its sign is seen.
 * - `noTrueNight` — the sun rises and sets, but twilight lasts all night, so the
 *   sign of Isha and / or Fajr never appears (persistent twilight). The existing
 *   high-latitude rule (`prayer-times.highLatitudeRule`) already places those two.
 * - `midnightSun` — the sun does not set (or sets so briefly that the night has
 *   no Fajr / Isha): no sunrise / Maghrib to take the other times from.
 * - `polarNight` — the sun does not rise, or stays so low for so short a while
 *   that Asr cannot be told apart from Dhuhr.
 */
export type PolarDayKind = "normal" | "noTrueNight" | "midnightSun" | "polarNight";

export interface PolarDay {
  kind: PolarDayKind;
  /** Markers with no time of their own at this place on this date. */
  missing: PrayerSlotId[];
  /** Whether the twilight sign of Fajr / Isha is absent although the sun sets. */
  twilightAbsent: { fajr: boolean; isha: boolean };
}

/** Rounding slack when comparing a time with the middle of the night (two rounded minutes). */
const MIDDLE_OF_NIGHT_SLACK_MS = 90_000;

/**
 * The method's own twilight angles, with the "middle of the night" fallback and
 * nothing else (no offsets, no method-specific adjustments). Under this rule
 * `adhan` returns the angle-based Fajr / Isha whenever the sun reaches the
 * angle, and exactly the middle of the night when it never does — which is how
 * a missing twilight sign is recognised without redoing the astronomy.
 */
function twilightProbe(method: CalculationMethodKey): CalculationParameters {
  const factory = CalculationMethod[method] ?? CalculationMethod[DEFAULT_CALCULATION_METHOD];
  const source = factory();
  const probe = new CalculationParameters(
    null,
    source.fajrAngle,
    source.ishaAngle,
    source.ishaInterval,
  );
  probe.highLatitudeRule = HighLatitudeRule.MiddleOfTheNight;
  return probe;
}

function twilightAbsence(
  coords: Coords,
  date: Date,
  method: CalculationMethodKey,
): PolarDay["twilightAbsent"] {
  const coordinates = new Coordinates(coords.latitude, coords.longitude);
  const probe = twilightProbe(method);
  const today = new PrayerTimes(coordinates, date, probe);
  const tomorrow = new PrayerTimes(coordinates, shiftPrayerDay(date, 1), probe);
  const interval = probe.ishaInterval > 0;
  // No sunset today: not a twilight question (the caller sees a missing time).
  if (!isValidPrayerTime(today.sunrise) || !isValidPrayerTime(today.maghrib)) {
    return { fajr: false, isha: false };
  }
  // The sun sets today but does not rise again tomorrow (the eve of the midnight
  // sun): there is no night for either sign to appear in. A method that still
  // fills in Fajr / Isha by its own seasonal rule (Moonsighting Committee) keeps
  // the day complete, so this is where such a day is recognised — from the plain
  // angles, the same way in both hemispheres, never from the method's adjustments.
  const measurable = [today.fajr, today.isha, tomorrow.sunrise].every(isValidPrayerTime);
  if (!measurable) return { fajr: true, isha: !interval };

  const halfNight = (tomorrow.sunrise.getTime() - today.maghrib.getTime()) / 2;
  const near = (a: number, b: number) => Math.abs(a - b) <= MIDDLE_OF_NIGHT_SLACK_MS;
  return {
    fajr: near(today.fajr.getTime(), today.sunrise.getTime() - halfNight),
    // A fixed interval after Maghrib (Umm al-Qura, Qatar) is a convention, never an absent sign.
    isha: interval ? false : near(today.isha.getTime(), today.maghrib.getTime() + halfNight),
  };
}

/** Classifies one day at one place. `date` is a prayer-day anchor (`prayerDayAnchor`). */
export function classifyPolarDay(
  coords: Coords,
  date: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
): PolarDay {
  // The plain astronomical day: no polar method, no manual offsets.
  const times = computePrayerTimes(coords, date, method, madhab);
  const missing = PRAYER_SLOT_ORDER.filter((id) => !isValidPrayerTime(times[id]));

  if (!hasCompletePrayerDay(times)) {
    return {
      kind: inSummerHalf(coords.latitude, date) ? "midnightSun" : "polarNight",
      missing,
      twilightAbsent: { fajr: false, isha: false },
    };
  }

  const twilightAbsent = twilightAbsence(coords, date, method);
  return {
    kind: twilightAbsent.fajr || twilightAbsent.isha ? "noTrueNight" : "normal",
    missing,
    twilightAbsent,
  };
}

/** True for the two kinds the polar method (not the high-latitude rule) decides. */
export function isSunlessOrNightlessKind(kind: PolarDayKind): boolean {
  return kind === "midnightSun" || kind === "polarNight";
}

export interface PolarOutlook {
  today: PolarDay;
  /** A midnight-sun / polar-night day today or within the look-ahead. */
  polarDaysAhead: boolean;
  /** Any affected day (also persistent twilight) today or within the look-ahead. */
  affectedDaysAhead: boolean;
}

/** How far ahead the settings and the guide look for an affected day. */
export const POLAR_LOOKAHEAD_DAYS = 30;

const OUTLOOK_CACHE = new Map<string, PolarOutlook>();
const OUTLOOK_CACHE_MAX = 32;

/**
 * Today's kind plus whether an affected day lies within the next
 * {@link POLAR_LOOKAHEAD_DAYS} days — what decides if the polar setting and the
 * guide link are shown. Remembered per place / day / method.
 */
export function polarOutlook(
  coords: Coords,
  date: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
): PolarOutlook {
  const key = [
    coords.latitude,
    coords.longitude,
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    method,
    madhab,
  ].join("|");
  const known = OUTLOOK_CACHE.get(key);
  if (known) return known;

  const today = classifyPolarDay(coords, date, method, madhab);
  let polarDaysAhead = isSunlessOrNightlessKind(today.kind);
  let affectedDaysAhead = today.kind !== "normal";
  for (let offset = 1; offset <= POLAR_LOOKAHEAD_DAYS && !polarDaysAhead; offset += 1) {
    const kind = classifyPolarDay(coords, shiftPrayerDay(date, offset), method, madhab).kind;
    if (kind !== "normal") affectedDaysAhead = true;
    if (isSunlessOrNightlessKind(kind)) polarDaysAhead = true;
  }

  const outlook: PolarOutlook = { today, polarDaysAhead, affectedDaysAhead };
  if (OUTLOOK_CACHE.size >= OUTLOOK_CACHE_MAX) OUTLOOK_CACHE.clear();
  OUTLOOK_CACHE.set(key, outlook);
  return outlook;
}

/** {@link polarOutlook} for a stored location. */
export function locationPolarOutlook(location: StoredLocation, date: Date): PolarOutlook {
  return polarOutlook(
    { latitude: location.latitude, longitude: location.longitude },
    date,
    location.method,
    location.madhab,
  );
}

/** The polar method a stored location uses. */
export function locationPolarMethod(location: Pick<StoredLocation, "polarMethod">): PolarMethodKey {
  return location.polarMethod ?? DEFAULT_POLAR_METHOD;
}

export interface PolarMethodPreview {
  method: PolarMethodKey;
  /** The day's six markers under this method (a missing one is an Invalid Date). */
  slots: PrayerSlot[];
}

/**
 * The day's times under each polar method, for the guide's "what each method
 * gives you today" comparison. Uses the location's own method, Asr madhab,
 * high-latitude rule and offsets — only the polar method varies.
 */
export function polarMethodPreviews(location: StoredLocation, date: Date): PolarMethodPreview[] {
  return POLAR_METHOD_KEYS.map((method) => ({
    method,
    slots: prayerSlots(computeLocationPrayerTimes({ ...location, polarMethod: method }, date)),
  }));
}
