import type { BuildRemindersOptions } from "@/lib/notifications/build-reminders";
import { liveListItemCount } from "@/lib/zikr-lists";
import { ensureZikrListsLoaded, zikrListsStore } from "@/stores/zikr-lists-store";

/**
 * The user's own adhkar lists that have a daily reminder time and something
 * to recite (an empty list stays off the Adhkar widget too, so it gets no nudge).
 */
export async function zikrListReminderOptions(): Promise<
  Pick<BuildRemindersOptions, "zikrListReminders">
> {
  await ensureZikrListsLoaded();
  return {
    zikrListReminders: zikrListsStore
      .getState()
      .lists.flatMap((list) =>
        list.reminderTime && liveListItemCount(list) > 0
          ? [{ id: list.id, title: list.title, time: list.reminderTime }]
          : [],
      ),
  };
}
