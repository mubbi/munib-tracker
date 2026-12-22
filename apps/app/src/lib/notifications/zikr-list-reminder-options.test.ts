import { zikrListReminderOptions } from "@/lib/notifications/zikr-list-reminder-options";
import { zikrListsStore } from "@/stores/zikr-lists-store";
import { resetZikrListsStores } from "@/test-support/store";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

beforeEach(resetZikrListsStores);

describe("zikrListReminderOptions", () => {
  it("loads the lists and passes on only those with a daily time and adhkar in them", async () => {
    const { load, createList, editList } = zikrListsStore.getState();
    await load();
    const timed = await createList("Commute", [{ ref: "zikr:m1", target: 3 }]);
    await createList("Anytime", [{ ref: "zikr:m1", target: 1 }]);
    const empty = await createList("Empty");
    // A personal zikr that was deleted (or hasn't synced yet) doesn't count.
    const dangling = await createList("Gone", [{ ref: "custom:deleted", target: 1 }]);
    for (const list of [timed, empty, dangling]) {
      await editList(list.id, (draft) => ({ ...draft, reminderTime: "07:15" }));
    }
    zikrListsStore.setState({ isReady: false, lists: [] });

    await expect(zikrListReminderOptions()).resolves.toEqual({
      zikrListReminders: [{ id: timed.id, title: "Commute", time: "07:15" }],
    });
  });
});
