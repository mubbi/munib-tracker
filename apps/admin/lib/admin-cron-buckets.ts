/**
 * HTTP cron buckets for external schedulers (e.g. cron-job.org).
 * Admin jobs are separate from the API's own notification crons (live-activities / surface-push modules).
 */

export type AdminCronHttpBucket = {
  /** URL segment: GET|POST /api/cron/:bucketId */
  id: string;
  description: string;
  /** Recommended UTC schedule for cron-job.org (5-field cron). */
  scheduleUtc: string;
  jobIds: readonly string[];
};

/** The one admin cron bucket (AGENTS.md: no non-Munib buckets). */
export const PROCESS_BROADCASTS_BUCKET = "process-broadcasts";

export const ADMIN_CRON_HTTP_BUCKETS: readonly AdminCronHttpBucket[] = [
  {
    id: PROCESS_BROADCASTS_BUCKET,
    description: "Scheduled broadcasts + stuck immediate sends (batched delivery)",
    scheduleUtc: "*/15 * * * *",
    jobIds: [PROCESS_BROADCASTS_BUCKET],
  },
] as const;

const bucketsById = new Map<string, AdminCronHttpBucket>(
  ADMIN_CRON_HTTP_BUCKETS.map((b) => [b.id, b]),
);

export function getAdminCronHttpBucket(bucketId: string): AdminCronHttpBucket | undefined {
  return bucketsById.get(bucketId);
}
