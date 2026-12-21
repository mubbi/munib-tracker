import { CIRCLE_TYPES, type CircleType } from "@munib-tracker/shared/circles";

/**
 * Pure helpers for the Circles module (`/circles`). The page is aggregate-only:
 * circles hold family members and children, so no names, nicknames or
 * per-circle rows are ever shown. Queries live in `lib/queries/circles.ts`.
 */

export const CIRCLE_TYPE_LABELS: Record<CircleType, string> = {
  family: "Family",
  partner: "Partner",
  khatm_group: "Group khatm",
};

export function circleTypeLabel(type: string): string {
  return (CIRCLE_TYPE_LABELS as Record<string, string>)[type] ?? type.replace(/_/g, " ");
}

/** Member-count buckets for the circle size chart (upper bound inclusive). */
export const CIRCLE_SIZE_BUCKETS = [
  { label: "Just the owner", max: 1 },
  { label: "2 members", max: 2 },
  { label: "3–5 members", max: 5 },
  { label: "6–10 members", max: 10 },
  { label: "11+ members", max: Number.POSITIVE_INFINITY },
] as const;

/** Fold `{ members, circles }` rows into the size buckets (all buckets present). */
export function bucketCircleSizes(rows: readonly { members: unknown; circles: unknown }[]) {
  const totals = CIRCLE_SIZE_BUCKETS.map((b) => ({ label: b.label, value: 0 }));
  for (const row of rows) {
    const members = Number(row.members ?? 0);
    const index = CIRCLE_SIZE_BUCKETS.findIndex((b) => members <= b.max);
    const slot = totals[index === -1 ? totals.length - 1 : index];
    if (slot) slot.value += Number(row.circles ?? 0);
  }
  return totals;
}

/** `{ type, count }` rows → one entry per circle type (zero-filled, fixed order). */
export function countsByCircleType(rows: readonly { type: string; count: unknown }[]) {
  const byType = new Map(rows.map((r) => [r.type, Number(r.count ?? 0)]));
  return CIRCLE_TYPES.map((type) => ({
    type,
    label: CIRCLE_TYPE_LABELS[type],
    value: byType.get(type) ?? 0,
  }));
}

/** a / b as a 0–1 share, or null when b is 0. */
export function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

/** `YYYY-MM-DD` (UTC) — `daily_signals.date` / `circle_nudges.day` are stored as text days. */
export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
