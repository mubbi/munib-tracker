import "server-only";
import { getAdminCronHttpBucket, PROCESS_BROADCASTS_BUCKET } from "@/lib/admin-cron-buckets";
import { recordCronRun } from "@/lib/cron/recordCronRun";
import { getAdminEnv } from "@/lib/env";
import { processDueBroadcasts } from "@/lib/notifications/broadcastCron";
import { tryAcquireCronLock } from "@/lib/redis/redisCronLock";

const BUCKET_ID = PROCESS_BROADCASTS_BUCKET;

/** ~14 minutes — slightly under the typical 15m external cron interval. */
const BROADCAST_CRON_LOCK_MS = 14 * 60 * 1000;

export type ProcessBroadcastsCronResult = {
  ok: true;
  processed: number[];
  skipped?: boolean;
  /** `CRON_DISABLED` is set — nothing ran (the dashboard shows the same flag). */
  disabled?: boolean;
};

export async function runProcessBroadcastsCron(): Promise<ProcessBroadcastsCronResult> {
  // Kill switch first: no lock, no DB, no `cron_runs` row (the dashboard's stall
  // alert is suppressed while the flag is on). Manual sends from the wizard are
  // operator-driven and still allowed.
  if (getAdminEnv().CRON_DISABLED) {
    return { ok: true, processed: [], skipped: true, disabled: true };
  }
  const dayBucket = new Date().toISOString().slice(0, 13); // YYYY-MM-DDTHH
  const acquired = await tryAcquireCronLock(BUCKET_ID, dayBucket, BROADCAST_CRON_LOCK_MS);
  if (!acquired) {
    return { ok: true, processed: [], skipped: true };
  }
  // Lock-skipped runs are not logged — the instance holding the lock records its own run.
  const jobIds = getAdminCronHttpBucket(BUCKET_ID)?.jobIds ?? [BUCKET_ID];
  const processed = await recordCronRun(BUCKET_ID, jobIds, () => processDueBroadcasts());
  return { ok: true, processed };
}
