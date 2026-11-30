import type { QazaPrayer, UserPreferences } from "@munib-tracker/shared/types";

import i18n from "@/i18n";
import {
  autoQazaActive,
  autoQazaKey,
  autoQazaReminderId,
  autoQazaWindows,
  autoQazaWitrChoice,
  groupAutoQazaWindows,
} from "@/lib/auto-qaza/rules";
import type { StoredLocation } from "@/lib/location";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { priorityForKind } from "@/lib/notifications/reminder-budget";

/**
 * Auto-qaza notice (§11 tier 1, "qaza"): fires when an unmarked fard's (or an
 * included Witr's) time ends and auto-qaza is on. The tracker write itself
 * happens in the auto-qaza pass (on foreground / while open); this reminder
 * only tells the user, so it is dropped as soon as the Salah is marked (the
 * next reschedule rebuilds it). Isha and Witr end together at Fajr and share one.
 */

const PRIORITY_AUTO_QAZA = priorityForKind("qaza", 60);
export const AUTO_QAZA_ROUTE = "/tracker";

/** The Salah whose time ends next, i.e. the one that starts when `prayerId` ends. */
const ENDED_BY: Record<QazaPrayer, string> = {
  fajr: "sunrise",
  dhuhr: "asr",
  asr: "maghrib",
  maghrib: "isha",
  isha: "fajr",
  witr: "fajr",
};

export interface AutoQazaReminderInput {
  /** `prayerId:date` keys already settled (logged, excused or combined) — no notice for them. */
  autoQazaSettled?: string[];
}

/** True when auto-qaza covers Witr right now (an explicit or madhhab "yes"). */
export function autoQazaIncludesWitr(prefs: UserPreferences): boolean {
  return autoQazaWitrChoice(prefs) === true;
}

/**
 * Localized title + body for one auto-qaza notice (shared with the in-app inbox
 * entry). `prayers` is one Salah, or Isha + Witr when both ended unmarked.
 */
export function autoQazaNoticeText(prayers: readonly QazaPrayer[]): {
  title: string;
  body: string;
} {
  const [first = "fajr"] = prayers;
  const prayer = i18n.t(`prayers.${first}`);
  const next = i18n.t(`prayers.${ENDED_BY[first]}`);
  if (prayers.length > 1) {
    return {
      title: i18n.t("autoQaza.notice.titleWithWitr", { prayer }),
      body: i18n.t("autoQaza.notice.bodyWithWitr", { prayer, next }),
    };
  }
  return {
    title: i18n.t("autoQaza.notice.title", { prayer }),
    body: i18n.t("autoQaza.notice.body", { prayer, next }),
  };
}

export function pushAutoQazaReminders(
  reminders: BuiltReminder[],
  prefs: UserPreferences,
  location: StoredLocation,
  now: Date,
  daysAhead: number,
  options: AutoQazaReminderInput,
): void {
  if (!prefs.notificationPrefs.masterEnabled) return;
  if (!autoQazaActive(prefs, location)) return;
  const settled = new Set(options.autoQazaSettled ?? []);
  const until = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  const due = autoQazaWindows(location, now, until, { witr: autoQazaIncludesWitr(prefs) }).filter(
    (window) => !settled.has(autoQazaKey(window.prayerId, window.date)),
  );
  for (const group of groupAutoQazaWindows(due)) {
    const [first] = group.prayers;
    if (!first) continue;
    reminders.push({
      id: autoQazaReminderId(first, group.date),
      fireAt: group.endsAt,
      ...autoQazaNoticeText(group.prayers),
      channelId: "qaza",
      repeat: "date",
      route: AUTO_QAZA_ROUTE,
      priority: PRIORITY_AUTO_QAZA,
    });
  }
}
