import type { UserPreferences } from "@munib-tracker/shared/types";
import i18n from "@/i18n";
import { handleExternalCommand } from "@/lib/external-commands";
import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import {
  type BuiltReminder,
  buildReminders,
  type ScheduledReminderRow,
  summarizeReminders,
} from "@/lib/notifications/build-reminders";
import {
  readNotificationPermissionUiState,
  requestNotificationPermission,
} from "@/lib/notifications/permissions";
import {
  isObligatoryPrayerId,
  MARK_ACTION_IDENTIFIER,
  markCommandFromReminderData,
  PRAYER_NOW_CATEGORY,
  type ReminderActionData,
  SNOOZE_ACTION_IDENTIFIER,
  SNOOZE_ID_PREFIX,
  SNOOZE_MINUTES,
} from "@/lib/notifications/reminder-actions";
import { collectReminderOptions } from "@/lib/notifications/reminder-options";
import { readSnoozeRestoreContext, shouldRestoreSnooze } from "@/lib/notifications/snooze-restore";
import { getWebNotificationBlockingReason } from "@/lib/notifications/web-environment";
import {
  armWebReminderTimer,
  cancelWebReminderTimers,
  cancelWebSnoozeTimers,
  scheduleWebReminderTimers,
} from "@/lib/notifications/web-reminder-scheduler";
import { captureAppException } from "@/lib/sentry";

export { MARK_ACTION_IDENTIFIER, PRAYER_NOW_CATEGORY, SNOOZE_ACTION_IDENTIFIER };

/**
 * Web build of the notification scheduler. Uses in-app timers + optional browser
 * notifications instead of expo-notifications (which is native-only).
 */

export async function configureNotifications(): Promise<void> {
  return;
}

/** Native only (notification action categories); the web has no "Mark prayed" action button. */
export async function setReminderMarkActionOpensApp(_opensApp: boolean): Promise<void> {
  return;
}

export async function getPermissionStatus(): Promise<"granted" | "denied" | "undetermined"> {
  if (getWebNotificationBlockingReason()) return "denied";
  return readNotificationPermissionUiState();
}

export const requestPermission = requestNotificationPermission;

/**
 * Bumped by every rebuild and by {@link cancelAll}. Web passes aren't serialized,
 * so a pass still loading its inputs checks this after the `await`: a newer pass
 * (fresher prefs — e.g. the master switch just turned off) or a local data wipe
 * started meanwhile, and the older pass must not arm its stale reminders over it.
 */
let generation = 0;

/** Drops every in-tab timer, snoozes included (local data wipe). */
export async function cancelAll(): Promise<void> {
  generation += 1;
  cancelWebReminderTimers();
}

export async function rescheduleAll(
  prefs: UserPreferences,
  location: StoredLocation = DEFAULT_LOCATION,
): Promise<void> {
  generation += 1;
  const pass = generation;
  // Reminders off: drop every timer, snoozes included — a snooze must not fire
  // after the master switch is turned off (MOB-Q-18).
  if (!prefs.notificationPrefs.masterEnabled) {
    cancelWebReminderTimers();
    return;
  }

  try {
    const options = await collectReminderOptions();
    // Superseded while the options loaded (a newer pass, or Reset app data).
    if (pass !== generation) return;
    const reminders = buildReminders(prefs, location, new Date(), options);
    // snooze:* timers survive the rebuild (scheduleWebReminderTimers preserves them),
    // except a Salah snooze once an excused period started or that Salah is marked.
    const restoreContext = readSnoozeRestoreContext(prefs);
    cancelWebSnoozeTimers((snooze) =>
      shouldRestoreSnooze(
        { prayerId: snooze.prayerId, prayerDate: snooze.prayerDateKey },
        restoreContext,
      ),
    );
    scheduleWebReminderTimers(reminders);
  } catch (error) {
    // Callers fire-and-forget (provider effects, `requestReminderReschedule`); a
    // throw here would become an unhandledrejection (Sentry `M_ID` / crescent math).
    captureAppException(error, { tags: { area: "notifications", phase: "reschedule" } });
  }
}

type WebReminderData = ReminderActionData & {
  channelId?: string;
  reminderId?: string;
  route?: string;
};

/**
 * Re-arms a prayer-time reminder `SNOOZE_MINUTES` from now via the web timer
 * scheduler (browser Notification API has no action buttons without a SW).
 */
export async function snoozeNotification(response: {
  notification?: {
    request?: {
      content?: { title?: string | null; body?: string | null; data?: WebReminderData };
    };
  };
}): Promise<void> {
  const content = response.notification?.request?.content;
  const data = content?.data ?? {};
  const fireAt = new Date(Date.now() + SNOOZE_MINUTES * 60_000);
  const reminder: BuiltReminder = {
    id: `${SNOOZE_ID_PREFIX}${data.reminderId ?? data.prayerId ?? "prayer"}:${fireAt.getTime()}`,
    fireAt,
    title: content?.title ?? i18n.t("notif.defaultTitle"),
    body: content?.body ?? "",
    channelId: (data.channelId as BuiltReminder["channelId"]) ?? "prayer",
    repeat: "date",
    route: data.route ?? "/tracker",
    priority: 10,
    ...(isObligatoryPrayerId(data.prayerId)
      ? { prayerId: data.prayerId, prayerDateKey: data.prayerDate }
      : {}),
  };
  armWebReminderTimer(reminder, new Date());
}

/**
 * Marks the named Salah (or current obligatory) from a web prayer-time action.
 */
export async function markFromNotification(response: {
  notification?: { request?: { content?: { data?: ReminderActionData } } };
}): Promise<void> {
  await handleExternalCommand(
    markCommandFromReminderData(response.notification?.request?.content?.data),
  );
}

export async function listScheduled(
  prefs: UserPreferences,
  location: StoredLocation = DEFAULT_LOCATION,
): Promise<ScheduledReminderRow[]> {
  if (!prefs.notificationPrefs.masterEnabled) return [];
  try {
    return summarizeReminders(
      buildReminders(prefs, location, new Date(), await collectReminderOptions()),
      prefs.timeFormat,
      new Date(),
      location.timeZone,
    );
  } catch (error) {
    captureAppException(error, { tags: { area: "notifications", phase: "list" } });
    return [];
  }
}
