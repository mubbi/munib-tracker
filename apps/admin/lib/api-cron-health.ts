import {
  API_CRON_JOB_IDS,
  API_CRON_JOBS,
  type ApiCronJobId,
} from "@munib-tracker/shared/admin-ops";

/**
 * Health of the API's own crons (DECISIONS D86) from their `cron_runs` rows
 * (`bucket_id` `api:*`). Pure — the reader is `getLatestApiCronRuns`.
 */

export type ApiCronRun = {
  bucketId: string;
  status: string;
  startedAt: Date;
  durationMs: number | null;
  errorMessage: string | null;
};

export type ApiCronState = "ok" | "error" | "stale" | "never";

export type ApiCronJobHealth = {
  id: ApiCronJobId;
  label: string;
  staleAfterMinutes: number;
  state: ApiCronState;
  latest: ApiCronRun | null;
  /** Most recent failed run (may be older than `latest`). */
  lastError: ApiCronRun | null;
};

export const API_CRON_STATE_LABELS: Record<ApiCronState, string> = {
  ok: "Healthy",
  error: "Last run failed",
  stale: "Not running",
  never: "No runs logged",
};

/**
 * One entry per known API job. `never` = no row yet (the API isn't deployed
 * with run logging, or the job never ran); `stale` = the last run is older than
 * the job's `staleAfterMinutes`; otherwise the last run's status decides.
 */
export function describeApiCronJobs(
  latest: readonly ApiCronRun[],
  lastErrors: readonly ApiCronRun[],
  now: Date,
): ApiCronJobHealth[] {
  return API_CRON_JOB_IDS.map((id) => {
    const { label, staleAfterMinutes } = API_CRON_JOBS[id];
    const run = latest.find((r) => r.bucketId === id) ?? null;
    const lastError = lastErrors.find((r) => r.bucketId === id) ?? null;
    let state: ApiCronState;
    if (!run) state = "never";
    else if (now.getTime() - run.startedAt.getTime() > staleAfterMinutes * 60_000) state = "stale";
    else state = run.status === "ok" ? "ok" : "error";
    return { id, label, staleAfterMinutes, state, latest: run, lastError };
  });
}

/** Human interval for a stale threshold ("30 min", "26 h", "8 d"). */
export function formatStaleAfter(minutes: number): string {
  if (minutes < 120) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} d`;
}
