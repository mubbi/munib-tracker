import type { PrayerStatus, UserPreferences } from "@munib-tracker/shared/types";

import { isObligatoryPrayerId } from "@/lib/notifications/reminder-actions";
import { trackerStore } from "@/stores/tracker-store";

/**
 * Whether a pending Salah snooze may survive a reschedule pass (MOB-Q-18). A
 * pass only keeps snoozes when it also arms reminders (master switch on and,
 * natively, permission granted); this decides per snooze on top of that.
 */
export type SnoozeRestoreContext = {
  /** An excused period (hayd / sick / travel) pauses every Salah nudge (D31 / rule 5). */
  excused: boolean;
  /** The tracker's active day and its statuses — a marked Salah needs no nudge. */
  trackerDate: string;
  prayerStatus: Readonly<Record<string, PrayerStatus | undefined>>;
};

/** The prayer metadata a snoozed reminder carries (`data` natively, `BuiltReminder` on web). */
export type SnoozedPrayer = { prayerId?: unknown; prayerDate?: unknown };

export function readSnoozeRestoreContext(prefs: UserPreferences): SnoozeRestoreContext {
  const { date, prayerStatus } = trackerStore.getState();
  return {
    excused: prefs.activeExcusedReason != null,
    trackerDate: date ?? "",
    prayerStatus: prayerStatus ?? {},
  };
}

export function shouldRestoreSnooze(
  snoozed: SnoozedPrayer | null | undefined,
  context: SnoozeRestoreContext,
): boolean {
  const prayerId = typeof snoozed?.prayerId === "string" ? snoozed.prayerId : undefined;
  // Not tied to a fard Salah: nothing here can make it stale.
  if (!isObligatoryPrayerId(prayerId)) return true;
  if (context.excused) return false;
  const prayerDate = typeof snoozed?.prayerDate === "string" ? snoozed.prayerDate : undefined;
  if (prayerDate == null || prayerDate !== context.trackerDate) return true;
  const status = context.prayerStatus[prayerId];
  return status == null || status === "pending";
}
