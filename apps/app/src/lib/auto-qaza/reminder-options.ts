import type { PrayerLog, UserPreferences } from "@munib-tracker/shared/types";

import { PrayerRepository } from "@/db";
import { prayerLogKey } from "@/db/keys";
import type { StoredLocation } from "@/lib/location";
import {
  type AutoQazaReminderInput,
  autoQazaIncludesWitr,
} from "@/lib/notifications/auto-qaza-reminders";
import { SCHEDULE_DAYS_AHEAD } from "@/lib/notifications/build-reminders";
import { locationStore } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";

import { autoQazaKey, autoQazaWindows, isAutoQazaDue, isAutoQazaEnabled } from "./rules";

/** Reads logs by `prayerId:date` from one `getAll()` snapshot. */
export function logLookup(logs: readonly PrayerLog[]) {
  const byKey = new Map(logs.map((log) => [prayerLogKey(log.prayerId, log.date), log]));
  return (prayerId: PrayerLog["prayerId"], date: string) => byKey.get(prayerLogKey(prayerId, date));
}

/**
 * Which upcoming fard are already settled (marked, excused, combined, or last
 * night's Isha logged after midnight), so the "added to Qaza" notice is only
 * armed for Salah still unmarked. Empty unless the user opted in, so nobody
 * else pays for the log read.
 */
export async function autoQazaReminderOptions(
  prefs: UserPreferences = preferencesStore.getState().prefs,
  location: StoredLocation = locationStore.getState().location,
  now = new Date(),
): Promise<AutoQazaReminderInput> {
  if (!isAutoQazaEnabled(prefs) || location.source === "default") return {};
  const until = new Date(now.getTime() + SCHEDULE_DAYS_AHEAD * 24 * 60 * 60 * 1000);
  const windows = autoQazaWindows(location, now, until, { witr: autoQazaIncludesWitr(prefs) });
  if (windows.length === 0) return { autoQazaSettled: [] };
  const getLog = logLookup(await PrayerRepository.getAll());
  const autoQazaSettled = windows
    .filter((window) => !isAutoQazaDue(window, getLog))
    .map((window) => autoQazaKey(window.prayerId, window.date));
  return { autoQazaSettled };
}
