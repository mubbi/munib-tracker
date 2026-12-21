import type { BuildRemindersOptions } from "@/lib/notifications/build-reminders";
import { ensureZikrListsLoaded, zikrListsStore } from "@/stores/zikr-lists-store";

/** The user's own adhkar lists that have a daily reminder time. */
export async function zikrListReminderOptions(): Promise<
  Pick<BuildRemindersOptions, "zikrListReminders">
> {
  await ensureZikrListsLoaded();
  return {
    zikrListReminders: zikrListsStore
      .getState()
      .lists.flatMap((list) =>
        list.reminderTime ? [{ id: list.id, title: list.title, time: list.reminderTime }] : [],
      ),
  };
}
