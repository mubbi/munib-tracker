import { BROADCAST_USER_BATCH_SIZE } from "@munib-tracker/shared";
import { BATCH_WORST_CASE_MS, PROCESS_ROUTE_MAX_DURATION_S } from "./broadcastBudget";

/** Rough processing time per user batch (DB insert + push fan-out). */
const SECONDS_PER_BATCH = 3;
/** Client round-trip between sequential process requests. */
const SECONDS_BETWEEN_REQUESTS = 0.5;
/**
 * Typical batches per `/process` request: the route keeps starting batches while
 * a worst-case batch still fits its function limit (see broadcastBudget).
 */
const BATCHES_PER_REQUEST = Math.max(
  1,
  Math.floor(
    (PROCESS_ROUTE_MAX_DURATION_S * 1000 - BATCH_WORST_CASE_MS) / 1000 / SECONDS_PER_BATCH,
  ),
);

export type BroadcastDurationEstimate = {
  batchCount: number;
  estimatedSeconds: number;
  label: string;
};

export function formatBroadcastDuration(seconds: number): string {
  if (seconds < 60) return `~${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `~${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (remMinutes === 0) return `~${hours} hour${hours === 1 ? "" : "s"}`;
  return `~${hours}h ${remMinutes}m`;
}

/** Estimate wall time for an immediate send processed in the admin UI. */
export function estimateImmediateBroadcastDuration(totalUsers: number): BroadcastDurationEstimate {
  const users = Math.max(0, Math.floor(totalUsers));
  const batchCount = users === 0 ? 0 : Math.ceil(users / BROADCAST_USER_BATCH_SIZE);
  const requestCount = batchCount === 0 ? 0 : Math.ceil(batchCount / BATCHES_PER_REQUEST);
  const estimatedSeconds = Math.ceil(
    batchCount * SECONDS_PER_BATCH + Math.max(0, requestCount - 1) * SECONDS_BETWEEN_REQUESTS,
  );
  return {
    batchCount,
    estimatedSeconds,
    label: batchCount === 0 ? "—" : formatBroadcastDuration(estimatedSeconds),
  };
}

/**
 * A `user_local` broadcast reaches each zone when its clock shows the scheduled
 * time: from UTC+14 to UTC−12 that is ~26 hours, plus each zone's delivery window.
 */
export const USER_LOCAL_SPREAD_LABEL =
  "~26 hours (each time zone as it reaches the time; older app versions at the UTC time)";
