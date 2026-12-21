/**
 * Date window + day series for the Auth & abuse page. Pure (no DB) — unit
 * tested in `auth-abuse.test.ts`.
 */

/** Window used when no period is selected. */
export const AUTH_ABUSE_DEFAULT_DAYS = 7;
/** Longest day-by-day chart; older parts of a long range only count in the totals. */
export const AUTH_ABUSE_MAX_CHART_DAYS = 92;

const DAY_MS = 86_400_000;

function utcMidnight(date: Date): Date {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export type AbuseWindow = {
  /** Lower bound for totals (undefined = since the beginning). */
  from?: Date;
  to: Date;
  /** First UTC day of the chart and how many days it shows. */
  chartSince: Date;
  chartDays: number;
  /** True when no period was selected and the default window applies. */
  isDefault: boolean;
};

/**
 * The selected range, or the last {@link AUTH_ABUSE_DEFAULT_DAYS} UTC days when
 * none is set. The chart covers the same range, capped to its last
 * {@link AUTH_ABUSE_MAX_CHART_DAYS} days.
 */
export function resolveAbuseWindow(
  range: { from?: Date; to?: Date },
  now: Date = new Date(),
): AbuseWindow {
  const isDefault = !range.from && !range.to;
  const to = range.to ?? now;
  const from = isDefault
    ? new Date(utcMidnight(now).getTime() - (AUTH_ABUSE_DEFAULT_DAYS - 1) * DAY_MS)
    : range.from;
  const lastDay = utcMidnight(to);
  const earliestChartDay = new Date(lastDay.getTime() - (AUTH_ABUSE_MAX_CHART_DAYS - 1) * DAY_MS);
  const firstDay = from ? utcMidnight(from) : earliestChartDay;
  const chartSince = firstDay > earliestChartDay ? firstDay : earliestChartDay;
  const chartDays = Math.max(
    1,
    Math.round((lastDay.getTime() - chartSince.getTime()) / DAY_MS) + 1,
  );
  return { from, to, chartSince, chartDays, isDefault };
}

/** One `{ day, count }` per UTC day from `since`, zero-filled where the query returned nothing. */
export function fillDailyCounts(
  rows: readonly { day: string; count: unknown }[],
  since: Date,
  days: number,
): { day: string; count: number }[] {
  const byDay = new Map(rows.map((r) => [r.day, Number(r.count ?? 0)]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(since.getTime() + i * DAY_MS).toISOString().slice(0, 10);
    return { day, count: byDay.get(day) ?? 0 };
  });
}

/** Short UTC day label for chart columns ("Dec 3"). */
export function shortDayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** "last 7 days" / "last 12 months" / "the selected period" for headings. */
export function abuseWindowLabel(preset: string | undefined, isDefault: boolean): string {
  if (isDefault || preset === "7d") return "last 7 days";
  if (preset === "30d") return "last 30 days";
  if (preset === "90d") return "last 90 days";
  if (preset === "365d") return "last 12 months";
  return "selected period";
}
