import type { PrayerId, SunnahPrayer, TimeFormat } from "@munib-tracker/shared/types";
import { CalculationMethod, Coordinates, HighLatitudeRule, Madhab, PrayerTimes } from "adhan";
import type { SymbolViewProps } from "expo-symbols";

import {
  formatDisplayTime,
  getZonedParts,
  prayerDayAnchor,
  shiftPrayerDay,
  wallClockInTimeZoneToDate,
} from "./time";

/**
 * On-device prayer-time calculation with the `adhan` library (already a
 * dependency, pure JS, offline). All six daily markers are derived from the
 * user's coordinates and the chosen calculation method + asr madhab.
 */

/** The six markers shown in the hero row, in chronological order. */
export type PrayerSlotId = "fajr" | "sunrise" | "dhuhr" | "asr" | "maghrib" | "isha";

/** Keys of `adhan`'s built-in calculation methods. */
export type CalculationMethodKey = keyof typeof CalculationMethod;

/** Asr shadow-length madhab. */
export type MadhabKey = "shafi" | "hanafi";

/**
 * High-latitude twilight rule (NF-2.21). Beyond ~48° the sun may never reach the
 * Fajr/Isha angles, so a substitution rule is needed. `recommended` picks per
 * latitude automatically; the others let the user match a local convention.
 */
export type HighLatitudeRuleKey =
  | "recommended"
  | "MiddleOfTheNight"
  | "SeventhOfTheNight"
  | "TwilightAngle";

export const HIGH_LATITUDE_RULE_KEYS: HighLatitudeRuleKey[] = [
  "recommended",
  "MiddleOfTheNight",
  "SeventhOfTheNight",
  "TwilightAngle",
];

export const DEFAULT_HIGH_LATITUDE_RULE: HighLatitudeRuleKey = "recommended";

/**
 * How a day's times are worked out when the sun does not set (midnight sun) or
 * does not rise (polar night), so that one or more times do not occur at all.
 * Sources and the reasoning for the default: `docs/proofs/polar-salah-times.md`.
 *
 * - `latitude45` — the clock times of latitude 45° on the same meridian and date
 *   (Islamic Fiqh Council, Muslim World League, 9th session, decision 6).
 * - `nearestLatitude` — the nearest latitude on the same meridian where every
 *   time occurs that day ("the nearest land"; `adhan` calls it `AqrabBalad`).
 * - `nearestDay` — the nearest date at the same place on which every time
 *   occurs (`adhan` calls it `AqrabYaum`).
 * - `unavailable` — no estimate: a time that does not occur shows "—".
 */
export type PolarMethodKey = "latitude45" | "nearestLatitude" | "nearestDay" | "unavailable";

export const POLAR_METHOD_KEYS: PolarMethodKey[] = [
  "latitude45",
  "nearestLatitude",
  "nearestDay",
  "unavailable",
];

/** The default for a stored location (the proof log, section 7, says why). */
export const DEFAULT_POLAR_METHOD: PolarMethodKey = "latitude45";

/** The reference latitude of the `latitude45` method. */
export const POLAR_REFERENCE_LATITUDE = 45;

/** Per-marker manual minute offset applied on top of the calculation (NF-2.20). */
export type PrayerAdjustments = Partial<Record<PrayerSlotId, number>>;

/**
 * Optional calculation refinements layered onto the method + madhab: a
 * high-latitude rule override (NF-2.21) and per-prayer minute offsets so times
 * match the local masjid's announced schedule (NF-2.20).
 */
export interface PrayerCalcExtras {
  highLatitudeRule?: HighLatitudeRuleKey;
  adjustments?: PrayerAdjustments;
  /**
   * Polar-day / polar-night estimation. Unset = `unavailable` (the plain
   * astronomical result); a stored location passes its own choice, which
   * defaults to {@link DEFAULT_POLAR_METHOD} (`locationCalcExtras`).
   */
  polarMethod?: PolarMethodKey;
}

export interface Coords {
  latitude: number;
  longitude: number;
}

export interface PrayerSlot {
  id: PrayerSlotId;
  /** Absolute time for this marker on the requested day. */
  date: Date;
  /** True when the time is a polar-region estimate, not a time that occurs here. */
  estimated?: boolean;
}

export interface NextPrayer {
  id: PrayerSlotId;
  date: Date;
  /** Whole minutes from `now` until this marker (never negative). */
  minutesUntil: number;
  /** True when `date` is a polar-region estimate (see {@link PolarMethodKey}). */
  estimated?: boolean;
  /** Index of the next upcoming marker, or -1 when it is tomorrow's Fajr. */
  activeIndex: number;
  /**
   * Index (into `PRAYER_SLOT_ORDER`) of the marker whose window is currently
   * running — the latest one that has already begun. This is what the hero
   * highlights: a card stays lit from its own time until the next marker
   * arrives, rather than jumping ahead to the upcoming prayer. Before today's
   * Fajr it is Isha (the previous night's window is still in effect).
   */
  currentIndex: number;
}

export const PRAYER_SLOT_ORDER: PrayerSlotId[] = [
  "fajr",
  "sunrise",
  "dhuhr",
  "asr",
  "maghrib",
  "isha",
];

/** SF Symbols / Material icons per marker (mirrors the tracker's iconography). */
export const PRAYER_SLOT_ICONS: Record<PrayerSlotId, SymbolViewProps["name"]> = {
  fajr: { ios: "sunrise.fill", android: "wb_twilight", web: "wb_twilight" },
  sunrise: { ios: "sun.horizon.fill", android: "wb_sunny", web: "wb_sunny" },
  dhuhr: { ios: "sun.max.fill", android: "light_mode", web: "light_mode" },
  asr: { ios: "cloud.sun.fill", android: "wb_cloudy", web: "wb_cloudy" },
  maghrib: { ios: "sunset.fill", android: "wb_twilight", web: "wb_twilight" },
  isha: { ios: "moon.stars.fill", android: "nightlight", web: "nightlight" },
};

export const DEFAULT_CALCULATION_METHOD: CalculationMethodKey = "MuslimWorldLeague";
export const DEFAULT_MADHAB: MadhabKey = "shafi";

/**
 * `adhan`'s built-in calculation methods in a sensible display order (most
 * globally used first). Labels + regional hints live in i18n under
 * `location.methods.*` / `location.methodHints.*` so they translate; this array
 * is the canonical enumeration the picker iterates over.
 */
export const CALCULATION_METHOD_KEYS: CalculationMethodKey[] = [
  "MuslimWorldLeague",
  "Egyptian",
  "Karachi",
  "UmmAlQura",
  "Dubai",
  "MoonsightingCommittee",
  "NorthAmerica",
  "Kuwait",
  "Qatar",
  "Singapore",
  "Tehran",
  "Turkey",
  "Other",
];

/** Resolves a high-latitude rule key into the `adhan` rule (NF-2.21). */
function resolveHighLatitudeRule(coordinates: Coordinates, key?: HighLatitudeRuleKey) {
  switch (key) {
    case "MiddleOfTheNight":
      return HighLatitudeRule.MiddleOfTheNight;
    case "SeventhOfTheNight":
      return HighLatitudeRule.SeventhOfTheNight;
    case "TwilightAngle":
      return HighLatitudeRule.TwilightAngle;
    default:
      // `recommended` (and unset) is latitude-aware; it substitutes a sane
      // fallback so Fajr/Isha stay computable in polar regions.
      return HighLatitudeRule.recommended(coordinates);
  }
}

function buildParameters(
  coordinates: Coordinates,
  method: CalculationMethodKey,
  madhab: MadhabKey,
  extras?: PrayerCalcExtras,
) {
  const factory = CalculationMethod[method] ?? CalculationMethod[DEFAULT_CALCULATION_METHOD];
  const params = factory();
  params.madhab = madhab === "hanafi" ? Madhab.Hanafi : Madhab.Shafi;
  params.highLatitudeRule = resolveHighLatitudeRule(coordinates, extras?.highLatitudeRule);
  // Per-prayer manual offsets so computed times match the local masjid (NF-2.20).
  if (extras?.adjustments) {
    params.adjustments = { ...params.adjustments, ...extras.adjustments };
  }
  return params;
}

/**
 * The astronomical result for a day: `adhan` with no polar resolution, so a time
 * that does not occur is an Invalid Date.
 *
 * `adhan`'s shadow-length Asr breaks down while the noon sun is within a few
 * degrees of the horizon (the weeks around the polar night): it lands at or
 * before Dhuhr, or after Maghrib. Such an Asr is no time at all, so it is
 * reported as not occurring rather than shown out of order.
 */
function astronomicalTimes(
  coordinates: Coordinates,
  date: Date,
  params: ReturnType<typeof buildParameters>,
): PrayerTimes {
  const times = new PrayerTimes(coordinates, date, params);
  if (isValidPrayerTime(times.asr)) {
    const asr = times.asr.getTime();
    const beforeDhuhr = isValidPrayerTime(times.dhuhr) && asr <= times.dhuhr.getTime();
    const afterMaghrib = isValidPrayerTime(times.maghrib) && asr >= times.maghrib.getTime();
    // Polar night: the sun never rises, so nothing casts the shadow Asr is read from.
    const noSun =
      !isValidPrayerTime(times.sunrise) &&
      !isValidPrayerTime(times.maghrib) &&
      !inSummerHalf(coordinates.latitude, date);
    if (beforeDhuhr || afterMaghrib || noSun) times.asr = new Date(Number.NaN);
  }
  return times;
}

/**
 * Whether `date` lies in the summer half of the year for this hemisphere
 * (between its spring and autumn equinoxes). Tells the midnight sun from the
 * polar night on a day when the sun neither rises nor sets.
 */
export function inSummerHalf(latitude: number, date: Date): boolean {
  const dayOfYear = (utcDayOf(date) - Date.UTC(date.getFullYear(), 0, 0)) / 86_400_000;
  // 20 March is day 79, 23 September day 266.
  const northernSummer = dayOfYear > 79 && dayOfYear < 266;
  return latitude >= 0 ? northernSummer : !northernSummer;
}

/** Which of a day's markers are polar-region estimates (absent = none). */
const ESTIMATED_SLOTS = new WeakMap<PrayerTimes, ReadonlySet<PrayerSlotId>>();
const NO_ESTIMATED_SLOTS: ReadonlySet<PrayerSlotId> = new Set();

/**
 * The markers of `times` that are estimates from the user's polar method, not
 * times that occur at this place on this date. Empty everywhere else.
 */
export function estimatedSlotsOf(times: PrayerTimes): ReadonlySet<PrayerSlotId> {
  return ESTIMATED_SLOTS.get(times) ?? NO_ESTIMATED_SLOTS;
}

/** True when any marker of the day is a polar-region estimate. */
export function hasEstimatedTimes(times: PrayerTimes): boolean {
  return estimatedSlotsOf(times).size > 0;
}

/** Local calendar day of an anchor as a UTC midnight (how `adhan` reads a date). */
function utcDayOf(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

/** `days` calendar days from `date` (the same step `adhan`'s resolver takes). */
function calendarDaysFrom(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

/** Degrees moved toward the equator per step of the nearest-latitude search (as `adhan`). */
const POLAR_LATITUDE_STEP = 0.5;
/** Half a year: the furthest a nearest-day search can need to look (as `adhan`). */
const POLAR_MAX_DAY_DISTANCE = 183;

/** Where a search ended, per place / day / settings (one search is up to ~360 `adhan` days). */
const POLAR_SEARCH_CACHE = new Map<string, number | null>();
const POLAR_SEARCH_CACHE_MAX = 256;

function rememberPolarSearch(key: string, find: () => number | null): number | null {
  const known = POLAR_SEARCH_CACHE.get(key);
  if (known !== undefined) return known;
  const found = find();
  if (POLAR_SEARCH_CACHE.size >= POLAR_SEARCH_CACHE_MAX) POLAR_SEARCH_CACHE.clear();
  POLAR_SEARCH_CACHE.set(key, found);
  return found;
}

/** A complete day to take the times from, and how far its clock is moved onto `date`. */
interface PolarReference {
  times: PrayerTimes;
  shiftMs: number;
}

/**
 * The day the estimate is taken from, or `null` when the method finds none.
 * Every candidate is a plain `adhan` calculation — only the place or the date
 * of the calculation changes, never the astronomy.
 */
function polarReference(
  coords: Coords,
  date: Date,
  method: CalculationMethodKey,
  madhab: MadhabKey,
  extras: PrayerCalcExtras | undefined,
  polarMethod: Exclude<PolarMethodKey, "unavailable">,
): PolarReference | null {
  const at = (latitude: number, day: Date): PrayerTimes => {
    const coordinates = new Coordinates(latitude, coords.longitude);
    return astronomicalTimes(
      coordinates,
      day,
      buildParameters(coordinates, method, madhab, extras),
    );
  };
  const toward = coords.latitude < 0 ? -1 : 1;

  if (polarMethod === "latitude45") {
    if (Math.abs(coords.latitude) <= POLAR_REFERENCE_LATITUDE) return null;
    const times = at(toward * POLAR_REFERENCE_LATITUDE, date);
    return hasCompletePrayerDay(times) ? { times, shiftMs: 0 } : null;
  }

  const key = [
    polarMethod,
    coords.latitude,
    coords.longitude,
    utcDayOf(date),
    method,
    madhab,
    extras?.highLatitudeRule ?? "",
    JSON.stringify(extras?.adjustments ?? {}),
  ].join("|");

  if (polarMethod === "nearestLatitude") {
    const latitude = rememberPolarSearch(key, () => {
      for (
        let candidate = Math.abs(coords.latitude) - POLAR_LATITUDE_STEP;
        candidate >= POLAR_REFERENCE_LATITUDE;
        candidate -= POLAR_LATITUDE_STEP
      ) {
        if (hasCompletePrayerDay(at(toward * candidate, date))) return toward * candidate;
      }
      return null;
    });
    if (latitude === null) return null;
    const times = at(latitude, date);
    return hasCompletePrayerDay(times) ? { times, shiftMs: 0 } : null;
  }

  // Nearest day: +1, −1, +2, −2 … (the order `adhan`'s AqrabYaum searches in).
  const offset = rememberPolarSearch(key, () => {
    for (let distance = 1; distance <= POLAR_MAX_DAY_DISTANCE; distance += 1) {
      for (const direction of [1, -1]) {
        const days = direction * distance;
        if (hasCompletePrayerDay(at(coords.latitude, calendarDaysFrom(date, days)))) return days;
      }
    }
    return null;
  });
  if (offset === null) return null;
  const day = calendarDaysFrom(date, offset);
  const times = at(coords.latitude, day);
  // The reference day's clock times, read on the requested day.
  return hasCompletePrayerDay(times) ? { times, shiftMs: utcDayOf(date) - utcDayOf(day) } : null;
}

/**
 * Computes the prayer times for a coordinate + day with `adhan`.
 *
 * On a day when a time does not occur (midnight sun, polar night and the days
 * around it) and `extras.polarMethod` asks for an estimate, the whole day is
 * taken from that method's reference and each marker that changed is recorded
 * as estimated ({@link estimatedSlotsOf}). Without a method the missing times
 * stay Invalid Dates — check them with {@link isValidPrayerTime}.
 */
export function computePrayerTimes(
  coords: Coords,
  date: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
  extras?: PrayerCalcExtras,
): PrayerTimes {
  const coordinates = new Coordinates(coords.latitude, coords.longitude);
  const times = astronomicalTimes(
    coordinates,
    date,
    buildParameters(coordinates, method, madhab, extras),
  );
  const polarMethod = extras?.polarMethod ?? "unavailable";
  if (polarMethod === "unavailable" || hasCompletePrayerDay(times)) return times;

  const reference = polarReference(coords, date, method, madhab, extras, polarMethod);
  if (!reference) return times;

  const estimated = new Set<PrayerSlotId>();
  for (const id of PRAYER_SLOT_ORDER) {
    const next = new Date(reference.times[id].getTime() + reference.shiftMs);
    const previous = times[id];
    // A marker that occurs here at the same minute is not an estimate.
    if (!isValidPrayerTime(previous) || Math.abs(previous.getTime() - next.getTime()) >= 60_000) {
      estimated.add(id);
    }
    times[id] = next;
  }
  times.sunset = new Date(reference.times.sunset.getTime() + reference.shiftMs);
  ESTIMATED_SLOTS.set(times, estimated);
  return times;
}

/**
 * Whether every marker computed to a real instant. Even with the high-latitude
 * rule, extreme polar days/nights can yield an invalid time — callers can use
 * this to show an "unavailable at this location" state instead of "NaNm".
 */
export function hasValidPrayerTimes(times: PrayerTimes): boolean {
  return prayerSlots(times).every((slot) => isValidPrayerTime(slot.date));
}

/**
 * Whether every marker occurs and they follow one another in order (Fajr,
 * sunrise, Dhuhr, Asr, Maghrib, Isha). A day that fails this is a polar-region
 * day: some time does not occur, or cannot be told apart from its neighbour.
 */
export function hasCompletePrayerDay(times: PrayerTimes): boolean {
  let previous = Number.NEGATIVE_INFINITY;
  for (const id of PRAYER_SLOT_ORDER) {
    const at = times[id].getTime();
    if (!Number.isFinite(at) || at <= previous) return false;
    previous = at;
  }
  return true;
}

/**
 * Whether a computed marker is a real instant. `adhan` returns an Invalid Date
 * (truthy!) when a marker does not occur — e.g. Maghrib / Isha / Fajr under the
 * midnight sun, where no high-latitude rule applies because there is no night.
 * Treat `false` as "no time available": never format, schedule or substitute it.
 */
export function isValidPrayerTime(date: Date | null | undefined): date is Date {
  return date instanceof Date && Number.isFinite(date.getTime());
}

/** What a prayer time shows when it does not occur at this place and date. */
export const PRAYER_TIME_UNAVAILABLE = "—";

/** The real instant, or `null` when the marker does not occur. */
function validOrNull(date: Date): Date | null {
  return isValidPrayerTime(date) ? date : null;
}

/** The day's markers that occur, in order. */
function validSlots(times: PrayerTimes): PrayerSlot[] {
  return prayerSlots(times).filter((slot) => isValidPrayerTime(slot.date));
}

/** The six ordered markers for the given day. */
export function prayerSlots(times: PrayerTimes): PrayerSlot[] {
  const estimated = estimatedSlotsOf(times);
  return PRAYER_SLOT_ORDER.map((id) =>
    estimated.has(id) ? { id, date: times[id], estimated: true } : { id, date: times[id] },
  );
}

/**
 * The latest marker whose time has begun. Before today's Fajr this returns the
 * previous day's Isha with its real instant, rather than today's future Isha.
 */
export function currentPrayer(
  coords: Coords,
  now: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
  timeZone?: string,
  extras?: PrayerCalcExtras,
): PrayerSlot {
  const anchor = prayerDayAnchor(now, timeZone);
  // Markers that do not occur (polar day / night) are skipped, never returned.
  const today = validSlots(computePrayerTimes(coords, anchor, method, madhab, extras));
  const current = [...today].reverse().find((slot) => slot.date.getTime() <= now.getTime());
  if (current) return current;

  const previousDay = shiftPrayerDay(anchor, -1);
  // Before today's Fajr the previous day's Isha (its last marker) is still running
  // — or, when that day had no Isha, its last marker that did occur.
  const previous = computePrayerTimes(coords, previousDay, method, madhab, extras);
  const previousSlots = validSlots(previous);
  // Dhuhr (solar transit) always occurs, so the fallback is never reached in practice.
  return previousSlots[previousSlots.length - 1] ?? { id: "dhuhr", date: previous.dhuhr };
}

/**
 * The next upcoming marker relative to `now`. After Isha it rolls over to
 * tomorrow's Fajr (so the countdown keeps working through the night).
 */
export function nextPrayer(
  coords: Coords,
  now: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
  timeZone?: string,
  extras?: PrayerCalcExtras,
): NextPrayer {
  const anchor = prayerDayAnchor(now, timeZone);
  const today = computePrayerTimes(coords, anchor, method, madhab, extras);
  const nowMs = now.getTime();

  // The currently running window: the latest marker that has already begun.
  // Slots are chronological, so the last one at or before `now` wins; before Fajr
  // nothing today has started yet, so the previous night's Isha is still active.
  // A marker that does not occur (Invalid Date: polar day / night) is skipped.
  const slots = prayerSlots(today);
  let currentIndex = PRAYER_SLOT_ORDER.length - 1;
  for (const [i, slot] of slots.entries()) {
    if (isValidPrayerTime(slot.date) && slot.date.getTime() <= nowMs) currentIndex = i;
  }

  let id: PrayerSlotId;
  let date: Date;
  let activeIndex: number;
  let estimated: boolean;

  // The first marker after `now` that really occurs (same order as adhan's
  // `nextPrayer`, which would otherwise hand back an Invalid Date).
  const upcomingIndex = slots.findIndex(
    (slot) => isValidPrayerTime(slot.date) && slot.date.getTime() > nowMs,
  );
  const upcoming = slots[upcomingIndex];
  if (upcoming) {
    id = upcoming.id;
    date = upcoming.date;
    activeIndex = upcomingIndex;
    estimated = upcoming.estimated === true;
  } else {
    // After the day's last marker: tomorrow's first marker that occurs (Fajr,
    // unless the night has none). Dhuhr (solar transit) always occurs.
    const tomorrow = computePrayerTimes(coords, shiftPrayerDay(anchor, 1), method, madhab, extras);
    const first: PrayerSlot = validSlots(tomorrow)[0] ?? { id: "dhuhr", date: tomorrow.dhuhr };
    id = first.id;
    date = first.date;
    activeIndex = -1;
    estimated = first.estimated === true;
  }

  const minutesUntil = Math.max(0, Math.round((date.getTime() - now.getTime()) / 60000));
  return estimated
    ? { id, date, minutesUntil, activeIndex, currentIndex, estimated }
    : { id, date, minutesUntil, activeIndex, currentIndex };
}

/**
 * Formats a marker time for display using the user's clock preference +
 * timezone. A marker that does not occur (null / Invalid Date) shows
 * {@link PRAYER_TIME_UNAVAILABLE}, never "Invalid Date".
 */
export function formatPrayerTime(
  date: Date | null | undefined,
  timeFormat: TimeFormat = "24",
  timeZone?: string,
): string {
  if (!isValidPrayerTime(date)) return PRAYER_TIME_UNAVAILABLE;
  return formatDisplayTime(date, timeFormat, timeZone);
}

/**
 * Marks a time as a polar-region estimate where there is no room for the word
 * (the hero row, widgets, the watch): "≈20:34". Screens with room also show the
 * localized "Estimated" label (`polar.estimated`).
 */
export const PRAYER_TIME_ESTIMATED_MARK = "≈";

/** {@link formatPrayerTime}, prefixed with {@link PRAYER_TIME_ESTIMATED_MARK} when `estimated`. */
export function formatMarkedPrayerTime(
  date: Date | null | undefined,
  timeFormat: TimeFormat = "24",
  timeZone?: string,
  estimated = false,
): string {
  const time = formatPrayerTime(date, timeFormat, timeZone);
  return estimated && isValidPrayerTime(date) ? `${PRAYER_TIME_ESTIMATED_MARK}${time}` : time;
}

/**
 * Whether a tracked prayer's time on `times` rests on a polar-region estimate:
 * its own marker, or the markers a sunnah time is derived from.
 */
export function isPrayerTimeEstimated(prayerId: PrayerId, times: PrayerTimes): boolean {
  const estimated = estimatedSlotsOf(times);
  if (estimated.size === 0) return false;
  switch (prayerId) {
    case "fajr":
    case "fajr_before":
      return estimated.has("fajr");
    case "dhuhr":
    case "dhuhr_before":
    case "dhuhr_after":
    case "dhuhr_after_extra":
      return estimated.has("dhuhr");
    case "asr":
    case "asr_before":
      return estimated.has("asr");
    case "maghrib":
    case "maghrib_before":
    case "maghrib_after":
      return estimated.has("maghrib");
    case "isha":
    case "isha_before":
    case "isha_after":
    case "witr":
      return estimated.has("isha");
    case "tahajjud":
      return estimated.has("fajr") || estimated.has("maghrib");
    case "ishraq":
    case "duha":
      return estimated.has("sunrise") || estimated.has("dhuhr");
    default:
      return false;
  }
}

/** Translator shape accepted by {@link formatDuration} (i18next `t` / widget `input.t`). */
export type DurationTranslate = (
  key: string,
  fallback: string,
  options: Record<string, unknown>,
) => string;

/**
 * Compact human duration for a whole-minute count, e.g. 27 → "27m", 95 → "1h 35m".
 * Used for the "next prayer in {{time}}" countdown line and the schedule card.
 * Pass `t` so the units follow the UI locale (`duration.*`, e.g. ar "1 س 35 د");
 * without it the English compact form is returned (tests / locale-free callers).
 */
export function formatDuration(minutes: number, t?: DurationTranslate): string {
  const total = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  if (hrs <= 0) {
    return t ? t("duration.minutes", "{{min}}m", { min: mins }) : `${mins}m`;
  }
  if (mins === 0) {
    return t ? t("duration.hours", "{{hours}}h", { hours: hrs }) : `${hrs}h`;
  }
  return t
    ? t("duration.hoursMinutes", "{{hours}}h {{min}}m", { hours: hrs, min: mins })
    : `${hrs}h ${mins}m`;
}

/**
 * Fraction (0..1) of the current prayer window that has already elapsed, given
 * the start of the running window and the next marker. Clamped so it stays a
 * valid progress value even at the exact boundaries.
 */
export function windowProgress(windowStart: Date, windowEnd: Date, now: Date): number {
  const total = windowEnd.getTime() - windowStart.getTime();
  if (total <= 0) return 0;
  const elapsed = now.getTime() - windowStart.getTime();
  return Math.min(1, Math.max(0, elapsed / total));
}

/** Minutes after sunrise when Ishraq begins (sun at a spear's length). */
export const ISHRAQ_AFTER_SUNRISE_MINUTES = 20;
/** Minutes before Dhuhr when zawal ends and the Duha window closes. */
export const DUHA_END_BEFORE_ZUHR_MINUTES = 15;

/** Zawal — the sun at its zenith, just before Dhuhr. */
export function zawalTime(dhuhr: Date): Date {
  return addMinutes(dhuhr, -DUHA_END_BEFORE_ZUHR_MINUTES);
}

/**
 * Mid-morning: halfway between sunrise and zawal. Hanafi scholars use this as the
 * boundary between Salah al-Ishraq (early forenoon) and Salah ad-Duha (later forenoon).
 */
export function midMorningTime(sunrise: Date, dhuhr: Date): Date {
  const zawal = zawalTime(dhuhr);
  return new Date(sunrise.getTime() + (zawal.getTime() - sunrise.getTime()) / 2);
}
/** Minutes after Isha when Witr is commonly prayed. */
export const WITR_AFTER_ISHA_MINUTES = 20;

export type ScheduleKind = "obligatory" | "optional" | "marker";

export type DailyScheduleEntryId = PrayerSlotId | SunnahPrayer | "witr";

export interface DailyScheduleEntry {
  id: DailyScheduleEntryId;
  kind: ScheduleKind;
  /** Absolute instant shown in the schedule; absent for flexible prayers. */
  at?: Date;
  /** Whether this entry's window is currently running. */
  active: boolean;
  /** True when `at` rests on a polar-region estimate (its own marker, or the ones it derives from). */
  estimated?: boolean;
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export interface NightDividers {
  midNight: Date;
  lastThird: Date;
  /** Whole minutes from Maghrib to Fajr. */
  nightDurationMinutes: number;
}

export interface WallClockTime {
  hour: number;
  minute: number;
}

/**
 * Islamic night runs from Maghrib to the next Fajr after that Maghrib.
 * Fajr is only rolled to the following calendar day when its wall clock is
 * not already later the same day (typical Maghrib evening → Fajr dawn).
 * Always advancing a day produced multi-day spans (e.g. 31h) for same-day
 * wall clocks such as 08:24 → 16:21.
 */
export function nightBoundsFromWallClock(
  maghrib: WallClockTime,
  fajr: WallClockTime,
  anchor: Date,
  timeZone?: string,
): { maghribAt: Date; fajrAt: Date } {
  const y = anchor.getFullYear();
  const m = anchor.getMonth() + 1;
  const d = anchor.getDate();
  const maghribAt = wallClockInTimeZoneToDate(y, m, d, maghrib.hour, maghrib.minute, timeZone);
  let fajrAt = wallClockInTimeZoneToDate(y, m, d, fajr.hour, fajr.minute, timeZone);
  if (fajrAt.getTime() <= maghribAt.getTime()) {
    const tomorrow = shiftPrayerDay(anchor, 1);
    fajrAt = wallClockInTimeZoneToDate(
      tomorrow.getFullYear(),
      tomorrow.getMonth() + 1,
      tomorrow.getDate(),
      fajr.hour,
      fajr.minute,
      timeZone,
    );
  }
  return { maghribAt, fajrAt };
}

/** Midpoint of the Islamic night (halfway between Maghrib and Fajr). */
export function midNightOfNight(maghrib: Date, fajr: Date): Date {
  const nightMs = fajr.getTime() - maghrib.getTime();
  return new Date(maghrib.getTime() + nightMs / 2);
}

/** Last third of the night — the preferred Tahajjud window. */
export function lastThirdOfNight(maghrib: Date, fajr: Date): Date {
  const nightMs = fajr.getTime() - maghrib.getTime();
  return new Date(fajr.getTime() - nightMs / 3);
}

/** Mid-night and last-third markers for a Maghrib→Fajr night span. */
export function computeNightDividers(maghrib: Date, fajr: Date): NightDividers {
  const nightMs = fajr.getTime() - maghrib.getTime();
  return {
    midNight: new Date(maghrib.getTime() + nightMs / 2),
    lastThird: new Date(fajr.getTime() - nightMs / 3),
    nightDurationMinutes: Math.round(nightMs / 60_000),
  };
}

/**
 * Maghrib→Fajr instants for the Islamic night that still contains `now`
 * (before Fajr), otherwise the upcoming night starting at the next Maghrib.
 */
export function resolveNightBoundsForNow(
  maghrib: WallClockTime,
  fajr: WallClockTime,
  now: Date,
  timeZone?: string,
): { maghribAt: Date; fajrAt: Date } | undefined {
  const anchor = prayerDayAnchor(now, timeZone);
  for (const dayOffset of [-1, 0, 1] as const) {
    const bounds = nightBoundsFromWallClock(
      maghrib,
      fajr,
      shiftPrayerDay(anchor, dayOffset),
      timeZone,
    );
    if (bounds.fajrAt.getTime() <= bounds.maghribAt.getTime()) continue;
    if (now.getTime() < bounds.fajrAt.getTime()) return bounds;
  }
  return undefined;
}

/**
 * Absolute Maghrib→Fajr instants for the upcoming Islamic night at a location,
 * or `null` when that night has no Maghrib or no Fajr (polar day / night): there
 * is no night to divide, and no time is substituted.
 */
export function detectNightPrayerBounds(
  coords: Coords,
  now: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
  extras?: PrayerCalcExtras,
  timeZone?: string,
): { maghribAt: Date; fajrAt: Date; maghrib: WallClockTime; fajr: WallClockTime } | null {
  const anchor = prayerDayAnchor(now, timeZone);
  const today = computePrayerTimes(coords, anchor, method, madhab, extras);
  const tomorrow = computePrayerTimes(coords, shiftPrayerDay(anchor, 1), method, madhab, extras);
  const yesterday = computePrayerTimes(coords, shiftPrayerDay(anchor, -1), method, madhab, extras);

  const maghribAt = now.getTime() < today.fajr.getTime() ? yesterday.maghrib : today.maghrib;
  const fajrAt = now.getTime() < today.fajr.getTime() ? today.fajr : tomorrow.fajr;
  // `getZonedParts` throws on an Invalid Date, so this must come first.
  if (!isValidPrayerTime(maghribAt) || !isValidPrayerTime(fajrAt)) return null;

  const maghrib = getZonedParts(maghribAt, timeZone);
  const fajr = getZonedParts(fajrAt, timeZone);
  return {
    maghribAt,
    fajrAt,
    maghrib: { hour: maghrib.hour, minute: maghrib.minute },
    fajr: { hour: fajr.hour, minute: fajr.minute },
  };
}

/**
 * Maghrib/Fajr wall-clock times for the upcoming Islamic night at a location,
 * or `null` when that night has no Maghrib or no Fajr.
 */
export function detectNightPrayerWallClock(
  coords: Coords,
  now: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
  extras?: PrayerCalcExtras,
  timeZone?: string,
): { maghrib: WallClockTime; fajr: WallClockTime } | null {
  const bounds = detectNightPrayerBounds(coords, now, method, madhab, extras, timeZone);
  return bounds ? { maghrib: bounds.maghrib, fajr: bounds.fajr } : null;
}

export function ishraqTime(sunrise: Date): Date {
  return addMinutes(sunrise, ISHRAQ_AFTER_SUNRISE_MINUTES);
}

/** Ishraq is prayed at the beginning of the forenoon, until mid-morning. */
export function ishraqWindow(sunrise: Date, dhuhr: Date): { start: Date; end: Date } {
  return { start: ishraqTime(sunrise), end: midMorningTime(sunrise, dhuhr) };
}

/**
 * Duha runs from mid-morning until zawal. The recommended time is the midpoint of
 * that window — when the sun's heat has intensified (the virtuous forenoon moment).
 */
export function duhaWindow(
  sunrise: Date,
  dhuhr: Date,
): { start: Date; end: Date; recommended: Date } {
  const start = midMorningTime(sunrise, dhuhr);
  const end = zawalTime(dhuhr);
  const midpoint = start.getTime() + (end.getTime() - start.getTime()) / 2;
  return { start, end, recommended: new Date(midpoint) };
}

export function witrTime(isha: Date): Date {
  return addMinutes(isha, WITR_AFTER_ISHA_MINUTES);
}

/** Upcoming Tahajjud marker: pre-dawn tonight or the one before tomorrow's Fajr. */
export function tahajjudTime(
  now: Date,
  today: PrayerTimes,
  tomorrowFajr: Date,
  yesterdayMaghrib: Date,
): Date {
  if (now.getTime() < today.fajr.getTime()) {
    return lastThirdOfNight(yesterdayMaghrib, today.fajr);
  }
  return lastThirdOfNight(today.maghrib, tomorrowFajr);
}

export interface PrayerTimeMap {
  [key: string]: string | undefined;
}

/** Computed HH:mm (or flexible label key) for every tracked prayer on a day. */
export function buildPrayerTimeMap(
  coords: Coords,
  now: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
  flexibleLabel = "Any time",
  timeFormat: TimeFormat = "24",
  timeZone?: string,
  extras?: PrayerCalcExtras,
): Record<PrayerId, string> {
  const anchor = prayerDayAnchor(now, timeZone);
  const today = computePrayerTimes(coords, anchor, method, madhab, extras);
  const tomorrowTimes = computePrayerTimes(
    coords,
    shiftPrayerDay(anchor, 1),
    method,
    madhab,
    extras,
  );
  const yesterdayTimes = computePrayerTimes(
    coords,
    shiftPrayerDay(anchor, -1),
    method,
    madhab,
    extras,
  );

  const duha = duhaWindow(today.sunrise, today.dhuhr);
  const format = (prayerId: PrayerId, at: Date): string =>
    formatMarkedPrayerTime(at, timeFormat, timeZone, isPrayerTimeEstimated(prayerId, today));
  const fajr = format("fajr", today.fajr);
  const dhuhr = format("dhuhr", today.dhuhr);
  const asr = format("asr", today.asr);
  const maghrib = format("maghrib", today.maghrib);
  const isha = format("isha", today.isha);

  return {
    fajr,
    dhuhr,
    asr,
    maghrib,
    isha,
    witr: format("witr", witrTime(today.isha)),
    tahajjud: format(
      "tahajjud",
      tahajjudTime(now, today, tomorrowTimes.fajr, yesterdayTimes.maghrib),
    ),
    ishraq: format("ishraq", ishraqTime(today.sunrise)),
    duha: format("duha", duha.recommended),
    tahiyyatul_masjid: flexibleLabel,
    hajat_istikhara: flexibleLabel,
    // NF-3.1 rawatib open with their fard's time (the tracker shows them as chips).
    fajr_before: fajr,
    dhuhr_before: dhuhr,
    dhuhr_after: dhuhr,
    dhuhr_after_extra: dhuhr,
    asr_before: asr,
    maghrib_before: maghrib,
    maghrib_after: maghrib,
    isha_before: isha,
    isha_after: isha,
  };
}

/**
 * Full chronological schedule for the home card: obligatory markers, sunnah
 * prayers with computed times, and flexible optional prayers at the end.
 */
export function buildDailySchedule(
  coords: Coords,
  now: Date,
  method: CalculationMethodKey = DEFAULT_CALCULATION_METHOD,
  madhab: MadhabKey = DEFAULT_MADHAB,
  timeZone?: string,
  extras?: PrayerCalcExtras,
): DailyScheduleEntry[] {
  const anchor = prayerDayAnchor(now, timeZone);
  const today = computePrayerTimes(coords, anchor, method, madhab, extras);
  const tomorrowTimes = computePrayerTimes(
    coords,
    shiftPrayerDay(anchor, 1),
    method,
    madhab,
    extras,
  );
  const yesterdayTimes = computePrayerTimes(
    coords,
    shiftPrayerDay(anchor, -1),
    method,
    madhab,
    extras,
  );

  const tahajjudAt = tahajjudTime(now, today, tomorrowTimes.fajr, yesterdayTimes.maghrib);
  const ishraq = ishraqWindow(today.sunrise, today.dhuhr);
  const duha = duhaWindow(today.sunrise, today.dhuhr);
  const witrAt = witrTime(today.isha);
  const fajrEnd = today.fajr.getTime();
  const ishraqEnd = ishraq.end.getTime();
  const duhaEnd = duha.end.getTime();
  const witrEnd = tomorrowTimes.fajr.getTime();
  const nowMs = now.getTime();

  const entries: DailyScheduleEntry[] = [
    {
      id: "tahajjud",
      kind: "optional",
      at: tahajjudAt,
      active: nowMs >= tahajjudAt.getTime() && nowMs < fajrEnd,
    },
    { id: "fajr", kind: "obligatory", at: today.fajr, active: false },
    { id: "sunrise", kind: "marker", at: today.sunrise, active: false },
    {
      id: "ishraq",
      kind: "optional",
      at: ishraq.start,
      active: nowMs >= ishraq.start.getTime() && nowMs < ishraqEnd,
    },
    {
      id: "duha",
      kind: "optional",
      at: duha.recommended,
      active: nowMs >= duha.start.getTime() && nowMs < duhaEnd,
    },
    { id: "dhuhr", kind: "obligatory", at: today.dhuhr, active: false },
    { id: "asr", kind: "obligatory", at: today.asr, active: false },
    { id: "maghrib", kind: "obligatory", at: today.maghrib, active: false },
    { id: "isha", kind: "obligatory", at: today.isha, active: false },
    {
      id: "witr",
      kind: "optional",
      at: witrAt,
      active: nowMs >= witrAt.getTime() && nowMs < witrEnd,
    },
    { id: "tahiyyatul_masjid", kind: "optional", active: false },
    { id: "hajat_istikhara", kind: "optional", active: false },
  ];

  // Highlight the obligatory prayer window that is currently running.
  const next = nextPrayer(coords, now, method, madhab, timeZone, extras);
  const slotActive = new Set<PrayerSlotId>();
  const currentSlotId = PRAYER_SLOT_ORDER[next.currentIndex];
  if (currentSlotId !== undefined) slotActive.add(currentSlotId);

  // A sunnah time is as estimated as the markers it is derived from.
  const est = estimatedSlotsOf(today);
  const estTomorrow = estimatedSlotsOf(tomorrowTimes);
  const estYesterday = estimatedSlotsOf(yesterdayTimes);
  const beforeFajr = isValidPrayerTime(today.fajr) && nowMs < today.fajr.getTime();
  const estimatedEntry: Partial<Record<DailyScheduleEntryId, boolean>> = {
    fajr: est.has("fajr"),
    sunrise: est.has("sunrise"),
    dhuhr: est.has("dhuhr"),
    asr: est.has("asr"),
    maghrib: est.has("maghrib"),
    isha: est.has("isha"),
    witr: est.has("isha"),
    ishraq: est.has("sunrise") || est.has("dhuhr"),
    duha: est.has("sunrise") || est.has("dhuhr"),
    tahajjud: beforeFajr
      ? estYesterday.has("maghrib") || est.has("fajr")
      : est.has("maghrib") || estTomorrow.has("fajr"),
  };

  return entries.map((item) => {
    const entry: DailyScheduleEntry =
      estimatedEntry[item.id] === true ? { ...item, estimated: true } : item;
    if (entry.id === "witr") {
      return { ...entry, active: nowMs >= witrAt.getTime() && nowMs < witrEnd };
    }
    if (entry.kind === "optional" && entry.at) return entry;
    if (entry.kind === "obligatory") {
      const slotId = entry.id as PrayerSlotId;
      if (PRAYER_SLOT_ORDER.includes(slotId)) {
        return { ...entry, active: slotActive.has(slotId) };
      }
    }
    return entry;
  });
}

/**
 * The next timed schedule entry after `now` — earliest future instant, not
 * first in display order (Tahajjud is listed first but may be hours away).
 */
export function nextScheduleEntry(
  schedule: DailyScheduleEntry[],
  now: Date,
): DailyScheduleEntry | undefined {
  const nowMs = now.getTime();
  let next: DailyScheduleEntry | undefined;
  let nextAt = Number.POSITIVE_INFINITY;

  for (const entry of schedule) {
    if (!entry.at) continue;
    const atMs = entry.at.getTime();
    if (atMs <= nowMs) continue;
    if (atMs < nextAt) {
      next = entry;
      nextAt = atMs;
    }
  }

  return next;
}

/**
 * Absolute fire time for a schedulable prayer reminder, or `null` when there is
 * none: a flexible prayer, or a marker that does not occur at this place and
 * date (polar day / night). Callers skip `null` — never substitute a time.
 */
export function prayerReminderTime(
  prayerId: PrayerId,
  times: PrayerTimes,
  tomorrowFajr: Date,
  yesterdayMaghrib: Date,
  now: Date,
): Date | null {
  switch (prayerId) {
    case "fajr":
      return validOrNull(times.fajr);
    case "dhuhr":
      return validOrNull(times.dhuhr);
    case "asr":
      return validOrNull(times.asr);
    case "maghrib":
      return validOrNull(times.maghrib);
    case "isha":
      return validOrNull(times.isha);
    case "witr":
      return validOrNull(witrTime(times.isha));
    case "tahajjud":
      return validOrNull(tahajjudTime(now, times, tomorrowFajr, yesterdayMaghrib));
    case "ishraq":
      return validOrNull(ishraqTime(times.sunrise));
    case "duha":
      return validOrNull(duhaWindow(times.sunrise, times.dhuhr).recommended);
    case "tahiyyatul_masjid":
    case "hajat_istikhara":
      return null;
    default:
      return null;
  }
}
