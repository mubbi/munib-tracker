/**
 * Wall-clock budgets so broadcast processing always finishes inside the
 * function's `maxDuration`. A batch is only *started* while a worst-case batch
 * still fits; the push phase of a batch has its own deadline, and every
 * provider request its own timeout (`PUSH_REQUEST_TIMEOUT_MS`).
 */

/** Push phase ceiling for one batch (all Expo chunks + Web Push sends). */
export const BATCH_PUSH_BUDGET_MS = 25_000;

/** Worst-case wall time of one batch: DB reads/writes + the push phase. */
export const BATCH_WORST_CASE_MS = BATCH_PUSH_BUDGET_MS + 10_000;

/** Headroom for the response / cron bookkeeping after the last batch. */
const FINISH_MARGIN_MS = 5_000;

/** `maxDuration` of `POST /api/broadcasts/[id]/process` (keep in sync with the route). */
export const PROCESS_ROUTE_MAX_DURATION_S = 60;

/** `maxDuration` of `/api/cron/process-broadcasts` (keep in sync with the route). */
export const CRON_ROUTE_MAX_DURATION_S = 300;

export type RunBudget = {
  /** True while a worst-case batch started now would still finish in time. */
  canStartBatch(): boolean;
  /** Deadline (epoch ms) for the push phase of a batch started now. */
  pushDeadline(): number;
  elapsedMs(): number;
};

export function createRunBudget(
  maxDurationSeconds: number,
  now: () => number = Date.now,
): RunBudget {
  const startedAt = now();
  const lastStart = startedAt + maxDurationSeconds * 1000 - BATCH_WORST_CASE_MS - FINISH_MARGIN_MS;
  return {
    canStartBatch: () => now() <= lastStart,
    pushDeadline: () => now() + BATCH_PUSH_BUDGET_MS,
    elapsedMs: () => now() - startedAt,
  };
}
