/**
 * Pure helpers for content-report insights, hotspots and bulk triage on
 * `/reports`. No DB or server-only imports (queries live in
 * `lib/queries/reports.ts`), so pages and tests share them.
 */

/** URL param that narrows the reports list to one piece of content. */
export const REPORT_CONTENT_PARAM = "content";

/** Open reports about one piece of content that make it a hotspot. */
export const HOTSPOT_MIN_OPEN = 2;
export const HOTSPOT_LIMIT = 10;

/** Most open reports one bulk triage changes (oldest first). */
export const BULK_TRIAGE_MAX = 200;

/** Weeks shown in the opened-vs-resolved table. */
export const REPORT_FLOW_WEEKS = 12;

const KIND_RE = /^[a-z][a-z0-9_]{0,39}$/;
const CONTENT_ID_MAX = 200;

export type ReportContentKey = { kind: string; contentId: string };

/**
 * `<kind>:<contentId>` — the kind never contains a colon, the id may (e.g.
 * `quran_ayah:2:255`), so the key splits on the first colon only.
 */
export function formatContentKey(kind: string, contentId: string): string {
  return `${kind}:${contentId}`;
}

/** Parse a `?content=` value; anything malformed is ignored (undefined). */
export function parseContentKey(raw: string | null | undefined): ReportContentKey | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const colon = value.indexOf(":");
  if (colon <= 0) return undefined;
  const kind = value.slice(0, colon);
  const contentId = value.slice(colon + 1);
  if (!KIND_RE.test(kind) || !contentId || contentId.length > CONTENT_ID_MAX) return undefined;
  return { kind, contentId };
}

export type BreakdownRow = { key: string | null; count: number | string };

/** `{ label, value }` bars, most first; a missing key gets `fallback`. */
export function breakdownBars(
  rows: readonly BreakdownRow[],
  label: (key: string) => string,
  fallback = "Unknown",
): { label: string; value: number }[] {
  return rows
    .map((row) => ({ label: row.key ? label(row.key) : fallback, value: Number(row.count) }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

export type ReportFlowWeek = { week: string; opened: number; resolved: number };

/** One entry per ISO week (Monday, UTC) from `since`, zero-filled. */
export function fillReportFlow(
  opened: readonly { week: string; count: number | string }[],
  resolved: readonly { week: string; count: number | string }[],
  since: Date,
  weeks: number,
): ReportFlowWeek[] {
  const openedBy = new Map(opened.map((r) => [r.week, Number(r.count)]));
  const resolvedBy = new Map(resolved.map((r) => [r.week, Number(r.count)]));
  return Array.from({ length: weeks }, (_, i) => {
    const week = new Date(since.getTime() + i * 7 * 86_400_000).toISOString().slice(0, 10);
    return { week, opened: openedBy.get(week) ?? 0, resolved: resolvedBy.get(week) ?? 0 };
  });
}

/** Seconds (or null) from a numeric / numeric-string percentile column. */
export function toSeconds(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
