/*
 * `HijriAdjustment` & co. are declared here, once: this file has no imports so
 * the API (nodenext resolution) can use it without pulling the shared type
 * graph, and `../types/preferences` re-exports these declarations.
 */

/** Whole-calendar Hijri shift in days (D14). +1 = "my months start one day later than predicted". */
export type HijriOffsetDays = -2 | -1 | 0 | 1 | 2;

/** Hijri month key `"YYYY-MM"`, e.g. `"1448-09"` for Ramadan 1448. */
export type HijriMonthKey = `${number}-${string}`;

/**
 * User correction of the computed Hijri calendar (D14, plan §4.5.11). Applied
 * once inside `apps/app/src/lib/hijri.ts`, so every surface agrees. Months
 * always stay 29 or 30 days long by construction.
 */
export interface HijriAdjustment {
  /** Whole-calendar shift in days, −2…+2. Default 0. */
  offsetDays: HijriOffsetDays;
  /** Per-month announced starts: key `"1448-09"` → Gregorian ISO date of day 1 in the user's area. */
  monthStarts?: Record<HijriMonthKey, string>;
  /** Method fingerprint when the corrections were made (Umm al-Qura / sighting + rounded lat/lon). */
  basis?: string;
  /** Display-only place name for `basis` ("Your corrections were made for <place>"). */
  basisPlace?: string;
  /** ISO datetime of the last edit. */
  updatedAt: string;
}

/**
 * Validation for the synced `UserPreferences.hijriAdjustment` blob (D14). Used
 * by the app when reading preferences and by the API when accepting a pushed
 * preferences record, so both sides agree on what a valid adjustment is.
 * Dependency-free so the API can import it without pulling the shared barrel.
 */

/** Allowed whole-calendar offsets, −2…+2 days. */
export const HIJRI_OFFSET_DAYS: readonly HijriOffsetDays[] = [-2, -1, 0, 1, 2];

/** Upper bound on stored per-month corrections (≈ 20 years of monthly announcements). */
export const MAX_HIJRI_MONTH_CORRECTIONS = 240;

/** `"YYYY-MM"` Hijri month key, years 1–9999, months 01–12. */
const MONTH_KEY_RE = /^(\d{1,4})-(0[1-9]|1[0-2])$/;
/** `"YYYY-MM-DD"` Gregorian ISO calendar date. */
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/**
 * ISO 8601 date-time as `Date#toISOString()` writes it (seconds / fraction and
 * the zone designator optional), e.g. `2026-11-23T10:00:00.000Z`.
 */
const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const MAX_BASIS_LENGTH = 64;
const MAX_PLACE_LENGTH = 120;

export function isHijriOffsetDays(value: unknown): value is HijriOffsetDays {
  return typeof value === "number" && (HIJRI_OFFSET_DAYS as readonly number[]).includes(value);
}

export function isHijriMonthKey(value: unknown): value is HijriMonthKey {
  if (typeof value !== "string") return false;
  const match = MONTH_KEY_RE.exec(value);
  return match !== null && Number(match[1]) >= 1;
}

/**
 * True for a real Gregorian calendar date in `YYYY-MM-DD` form, years 0001–9999.
 * The round trip goes through `setUTCFullYear` because `Date.UTC` maps years
 * 0–99 onto 1900–1999 (which made e.g. `"0050-01-01"` fail).
 */
export function isIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** True for an ISO 8601 date-time string (`toISOString()` form) that parses to a real instant. */
export function isIsoDateTime(value: unknown): value is string {
  return (
    typeof value === "string" && ISO_DATETIME_RE.test(value) && !Number.isNaN(Date.parse(value))
  );
}

/**
 * Returns a clean copy of a stored/pushed adjustment, or `undefined` when the
 * value is not a usable adjustment. Invalid individual month corrections are
 * dropped (never the whole blob), so one bad entry can't wipe the others.
 */
export function sanitizeHijriAdjustment(value: unknown): HijriAdjustment | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (!isHijriOffsetDays(raw.offsetDays)) return undefined;
  if (!isIsoDateTime(raw.updatedAt)) return undefined;
  const result: HijriAdjustment = { offsetDays: raw.offsetDays, updatedAt: raw.updatedAt };

  if (raw.monthStarts && typeof raw.monthStarts === "object" && !Array.isArray(raw.monthStarts)) {
    const entries = Object.entries(raw.monthStarts as Record<string, unknown>)
      .filter(
        (entry): entry is [HijriMonthKey, string] =>
          isHijriMonthKey(entry[0]) && isIsoCalendarDate(entry[1]),
      )
      .sort(([a], [b]) => compareMonthKeys(a, b))
      .slice(-MAX_HIJRI_MONTH_CORRECTIONS);
    if (entries.length > 0) {
      result.monthStarts = Object.fromEntries(entries) as Record<HijriMonthKey, string>;
    }
  }
  if (typeof raw.basis === "string" && raw.basis.length > 0) {
    result.basis = raw.basis.slice(0, MAX_BASIS_LENGTH);
  }
  if (typeof raw.basisPlace === "string" && raw.basisPlace.length > 0) {
    result.basisPlace = raw.basisPlace.slice(0, MAX_PLACE_LENGTH);
  }
  return result;
}

/** True when a value passes {@link sanitizeHijriAdjustment} unchanged in meaning. */
export function isHijriAdjustment(value: unknown): value is HijriAdjustment {
  return sanitizeHijriAdjustment(value) !== undefined;
}

function compareMonthKeys(a: string, b: string): number {
  const index = (key: string) => {
    const [year = 0, month = 0] = key.split("-").map(Number);
    return year * 12 + month;
  };
  return index(a) - index(b);
}
