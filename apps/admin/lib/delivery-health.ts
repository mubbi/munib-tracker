/**
 * Pure helpers for the Push delivery module (`/delivery`): health of the
 * ActivityKit (Live Activity) and surface-push (Expo / Web Push) job queues.
 * Queries live in `lib/queries/delivery.ts`.
 */

/** A pending job this far past its `executeAt` counts as overdue (cron / QStash lag). */
export const OVERDUE_AFTER_MS = 5 * 60_000;
/** A `processing` job untouched this long is stuck (a worker died mid-claim). */
export const STUCK_AFTER_MS = 15 * 60_000;
/** Overdue backlog that turns the pipeline badge red. */
export const OVERDUE_ALERT_THRESHOLD = 25;
/** 24-hour failure share that turns the pipeline badge amber. */
export const FAILURE_RATE_WARNING = 0.05;

export type PipelineCounts = {
  pending: number;
  overdue: number;
  stuck: number;
  delivered24h: number;
  failed24h: number;
};

export type PipelineHealth = "healthy" | "degraded" | "failing" | "idle";

/** Share of finished jobs in the last 24 h that failed (null when none finished). */
export function failureRate(counts: Pick<PipelineCounts, "delivered24h" | "failed24h">) {
  const finished = counts.delivered24h + counts.failed24h;
  return finished > 0 ? counts.failed24h / finished : null;
}

export function pipelineHealth(counts: PipelineCounts): PipelineHealth {
  const rate = failureRate(counts);
  if (counts.overdue >= OVERDUE_ALERT_THRESHOLD || counts.stuck > 0) return "failing";
  if (counts.overdue > 0 || (rate != null && rate >= FAILURE_RATE_WARNING)) return "degraded";
  if (counts.pending === 0 && counts.delivered24h === 0 && counts.failed24h === 0) return "idle";
  return "healthy";
}

export const PIPELINE_HEALTH_LABELS: Record<PipelineHealth, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  failing: "Needs attention",
  idle: "Idle",
};

export function pipelineHealthVariant(
  health: PipelineHealth,
): "brand" | "warning" | "danger" | "muted" {
  if (health === "healthy") return "brand";
  if (health === "degraded") return "warning";
  if (health === "failing") return "danger";
  return "muted";
}

/**
 * Bracketed text is dropped before grouping: Expo puts the push token there
 * (`ExponentPushToken[…]`), which is both a device identifier and unique per
 * row — left in, every failing device would be its own "top error". POSIX
 * (Postgres) form; {@link normalizeDeliveryError} applies the JS twin.
 */
export const ERROR_BRACKET_PATTERN = "\\[[^]]*\\]";
const ERROR_BRACKET_RE = /\[[^\]]*\]/g;
/** What a bracketed span is replaced with (SQL and JS). */
export const ERROR_BRACKET_REPLACEMENT = "[…]";

/**
 * SQL pattern used to fold provider error strings into groups: long hex / uuid
 * runs, then digit runs, become `#`. Kept here so the grouping is documented
 * and unit-tested with {@link normalizeDeliveryError}.
 */
export const ERROR_NORMALIZE_PATTERN = "[0-9a-fA-F-]{16,}|[0-9]+";
export const ERROR_SNIPPET_LENGTH = 140;

/** JS twin of the SQL normalisation (tests, per-user diagnostics, display fallbacks). */
export function normalizeDeliveryError(message: string): string {
  return message
    .replace(ERROR_BRACKET_RE, ERROR_BRACKET_REPLACEMENT)
    .replace(new RegExp(ERROR_NORMALIZE_PATTERN, "g"), "#")
    .slice(0, ERROR_SNIPPET_LENGTH);
}

export type DailyOutcomeRow = { day: string; delivered: unknown; failed: unknown };

/** One entry per UTC day from `since` (zero-filled), for the outcome chart. */
export function fillDailyOutcomes(
  rows: readonly DailyOutcomeRow[],
  since: Date,
  days: number,
): { day: string; delivered: number; failed: number }[] {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    const row = byDay.get(day);
    return { day, delivered: Number(row?.delivered ?? 0), failed: Number(row?.failed ?? 0) };
  });
}
