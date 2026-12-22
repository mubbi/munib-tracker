/** Shared filter helpers for server-rendered list pages (`?from=&to=&period=…`). */

import {
  CLIENT_PLATFORMS,
  type ClientPlatform,
  DATE_PRESETS,
  type DatePreset,
} from "./filter-options";

/** Parse a `<input type="date">` value (YYYY-MM-DD) to the start of that day. */
export function parseDateStart(raw: string | undefined): Date | undefined {
  if (!raw) return undefined;
  const d = new Date(`${raw}T00:00:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Parse a `<input type="date">` value to the end of that day (inclusive `to`). */
export function parseDateEnd(raw: string | undefined): Date | undefined {
  if (!raw) return undefined;
  const d = new Date(`${raw}T23:59:59.999`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** A raw Next.js search-param value: `?q=a&q=b` arrives as an array at runtime. */
export type SearchParamValue = string | string[] | undefined;

/** Normalize a search-param string: first value of a repeat, trimmed, "" = "no filter". */
export function cleanParam(raw: SearchParamValue): string | undefined {
  const v = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return v ? v : undefined;
}

/** True if any of the given params is set — used to show the "Clear" control. */
export function hasActiveFilters(...values: SearchParamValue[]): boolean {
  return values.some((v) => cleanParam(v) !== undefined);
}

export function parseOptionalInt(raw: string | undefined): number | undefined {
  if (!raw?.trim()) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
}

export function parseOptionalBool(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  if (raw === "1" || raw === "true" || raw === "yes") return true;
  if (raw === "0" || raw === "false" || raw === "no") return false;
  return undefined;
}

export function parseClientPlatform(raw: string | undefined): ClientPlatform | undefined {
  const value = cleanParam(raw);
  if (value && (CLIENT_PLATFORMS as readonly string[]).includes(value)) {
    return value as ClientPlatform;
  }
  return undefined;
}

/**
 * Length of each rolling preset. Every `DATE_PRESETS` entry except "custom"
 * must be here — a missing one silently resolved to "no date range".
 */
const PRESET_DAYS: Record<Exclude<DatePreset, "custom">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "365d": 365,
};

/**
 * Resolve `period` preset or explicit `from`/`to` into a date range. A rolling
 * preset wins over leftover dates (the filter form keeps the date boxes filled
 * when an admin switches "Period" back to "Last 7 days"); `from`/`to` apply
 * when the period is "custom" or empty.
 */
export function resolveDateRange(
  period: string | undefined,
  fromRaw: string | undefined,
  toRaw: string | undefined,
): { from?: Date; to?: Date; preset?: DatePreset } {
  const isPreset =
    period != null && period !== "custom" && DATE_PRESETS.includes(period as DatePreset);
  const fromParam = parseDateStart(fromRaw);
  const toParam = parseDateEnd(toRaw);

  if (!isPreset && (fromParam || toParam)) {
    return { from: fromParam, to: toParam ?? new Date(), preset: "custom" };
  }

  if (isPreset) {
    const preset = period as Exclude<DatePreset, "custom">;
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - PRESET_DAYS[preset]);
    from.setHours(0, 0, 0, 0);
    return { from, to, preset };
  }

  return {};
}

/** Build query-string params for pagination links — drops empty values and `page`. */
export function filterParamsForPagination(
  params: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" && value) continue;
    const cleaned = cleanParam(value);
    if (cleaned) out[key] = cleaned;
  }
  return out;
}

export type DateRangeParams = {
  period?: string;
  from?: string;
  to?: string;
};

export function parseDateRangeParams(params: DateRangeParams): {
  from?: Date;
  to?: Date;
  preset?: DatePreset;
} {
  return resolveDateRange(
    cleanParam(params.period),
    cleanParam(params.from),
    cleanParam(params.to),
  );
}
