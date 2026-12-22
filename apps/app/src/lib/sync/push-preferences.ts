import type { SyncRecordDto } from "@munib-tracker/api-client";
import type { UserPreferences } from "@munib-tracker/shared/types";

import { syncPush } from "@/api/endpoints";
import { SessionStore } from "@/auth/session-store";
import { DB_KEYS } from "@/db/keys";
import { updateJSON } from "@/db/store";
import { localDataBelongsTo } from "@/lib/auth/local-data-owner";
import { hydrateRemoteConfig, isFeatureSwitchOn } from "@/lib/remote-config";
import { clearPreferencesDirty } from "@/lib/sync/preferences-cloud-sync";
import { syncedPreferencesData } from "@/sync/records";
import type { SyncMetadata } from "@/sync/sync-engine";

const PREFERENCES_DEBOUNCE_MS = 400;

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function preferencesRecord(prefs: UserPreferences): SyncRecordDto {
  return {
    entity: "preferences",
    id: "preferences",
    // B4 device preferences and the D46 excused period never sync in plaintext.
    data: syncedPreferencesData(prefs),
    updatedAt: prefs.updatedAt ?? new Date().toISOString(),
  };
}

/**
 * Pushes the current preferences blob immediately (used before an RTL reload
 * so the new locale survives the native restart).
 */
export async function pushPreferencesNow(prefs: UserPreferences): Promise<boolean> {
  const session = await SessionStore.get();
  if (!session || session.accountType === "guest") return false;
  // D47 handoff: another account's preferences must never reach this account.
  // The full sync (which wipes them first) is the only path that moves the owner.
  if (!(await localDataBelongsTo(session))) return false;
  // D85: uploads paused by ops — stay dirty; the next full sync after resume sends them.
  await hydrateRemoteConfig();
  if (!isFeatureSwitchOn("cloud_sync_upload")) return false;

  await syncPush(session.accessToken, [preferencesRecord(prefs)]);

  // Do NOT advance `lastPushedAt` here. That watermark gates the full delta push
  // in `runSync`; bumping it to "now" after a prefs-only write would skip any
  // tracking records whose `updatedAt` is older than this moment (prayer logs,
  // location, etc.) until they are edited again.
  // Under the key lock: a sync finishing meanwhile writes its new cursors, and a
  // plain read-then-write here could put the old ones (and an older handled
  // reset, which would then wipe the device again) back.
  const lastOutcomeAt = new Date().toISOString();
  await updateJSON<SyncMetadata>(DB_KEYS.syncMetadata, {}, (meta) => ({ ...meta, lastOutcomeAt }));

  return true;
}

/** Debounced cloud push for non-reload preference edits. */
export function schedulePreferencesCloudSync(prefs: UserPreferences): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void pushPreferencesNow(prefs)
      .then((pushed) => {
        if (pushed) clearPreferencesDirty();
      })
      .catch(() => {
        // Offline or blocked — a later foreground sync will retry.
      });
  }, PREFERENCES_DEBOUNCE_MS);
}

export function cancelScheduledPreferencesCloudSync(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}
