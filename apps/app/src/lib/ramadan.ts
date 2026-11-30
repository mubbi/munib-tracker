import { gregorianToHijri, type HijriDate, hijriMonthLength } from "./hijri";
import { computeLocationPrayerTimes, type StoredLocation } from "./location";
import { estimatedSlotsOf, isValidPrayerTime } from "./prayer-times";
import { prayerDayAnchor } from "./time";

/** Ramadan is the 9th month of the Hijri calendar. */
export const RAMADAN_MONTH = 9;

export interface RamadanInfo {
  isRamadan: boolean;
  /** Day of Ramadan (1..30) when `isRamadan`, else 0. */
  day: number;
  /** Days in this Ramadan (29 or 30). */
  totalDays: number;
  hijriYear: number;
  /** Hijri year whose Ramadan days appear in the fasting log grid. */
  fastingLogHijriYear: number;
  /** Length of that Ramadan (29 or 30 days). */
  fastingLogTotalDays: number;
  /**
   * Suhoor ends at Fajr; `null` when Fajr does not occur at this place and date
   * (e.g. the midnight sun) — shown as unavailable, never as a substitute time.
   */
  suhoorEnds: Date | null;
  /** Iftar begins at Maghrib; `null` when Maghrib does not occur (see `suhoorEnds`). */
  iftar: Date | null;
  /** True when `suhoorEnds` is a polar-region estimate (the user's polar method). */
  suhoorEstimated: boolean;
  /** True when `iftar` is a polar-region estimate. */
  iftarEstimated: boolean;
}

/**
 * Which Hijri year's Ramadan the fasting log should show. During or after
 * Ramadan in year Y → Y; before Ramadan in year Y → Y − 1 (the last completed
 * Ramadan) so the log stays editable after the Hijri year rolls.
 */
export function getFastingLogHijriYear(hijri: Pick<HijriDate, "year" | "month">): number {
  return hijri.month >= RAMADAN_MONTH ? hijri.year : hijri.year - 1;
}

/**
 * Ramadan status + today's suhoor (Fajr) / iftar (Maghrib) for the stored
 * location, computed on-device from the Hijri date and the `adhan` engine (no
 * network). `isRamadan` drives the home Ramadan card; the fasting times drive the
 * Ramadan screen countdown.
 */
export function getRamadanInfo(location: StoredLocation, now: Date = new Date()): RamadanInfo {
  const hijri = gregorianToHijri(now, location.timeZone);
  const isRamadan = hijri.month === RAMADAN_MONTH;
  const anchor = prayerDayAnchor(now, location.timeZone);
  const times = computeLocationPrayerTimes(location, anchor);

  const fastingLogHijriYear = getFastingLogHijriYear(hijri);

  return {
    isRamadan,
    day: isRamadan ? hijri.day : 0,
    totalDays: hijriMonthLength(hijri.year, RAMADAN_MONTH),
    hijriYear: hijri.year,
    fastingLogHijriYear,
    fastingLogTotalDays: hijriMonthLength(fastingLogHijriYear, RAMADAN_MONTH),
    suhoorEnds: isValidPrayerTime(times.fajr) ? times.fajr : null,
    iftar: isValidPrayerTime(times.maghrib) ? times.maghrib : null,
    suhoorEstimated: isValidPrayerTime(times.fajr) && estimatedSlotsOf(times).has("fajr"),
    iftarEstimated: isValidPrayerTime(times.maghrib) && estimatedSlotsOf(times).has("maghrib"),
  };
}
