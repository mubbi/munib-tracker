import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";

/**
 * One-time "What App Lock changes" notice for people who turned App Lock on
 * before the disclosure existed. Device-level (`deviceLocal`: never synced or
 * backed up; cleared by Reset app data, which also clears App Lock). Also set
 * when someone passes the disclosure in the enable flow, so new enablers never
 * get the notice on top of what they just read.
 */
export async function hasSeenAppLockLimitsNotice(): Promise<boolean> {
  return (await readJSON<boolean>(DB_KEYS.appLockLimitsNoticeSeen, false)) === true;
}

export async function markAppLockLimitsNoticeSeen(): Promise<void> {
  await writeJSON(DB_KEYS.appLockLimitsNoticeSeen, true);
}
