import { zikrListReminderOptions } from "@/lib/notifications/zikr-list-reminder-options";
import { zikrListsStore } from "@/stores/zikr-lists-store";
import { resetZikrListsStores } from "@/test-support/store";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

beforeEach(resetZikrListsStores);

describe("zikrListReminderOptions", () => {
  it("loads the lists and passes on only those with a daily time", async () => {
    const { load, createList, editList } = zikrListsStore.getState();
    await load();
    const timed = await createList("Commute");
    await createList("Anytime");
    await editList(timed.id, (draft) => ({ ...draft, reminderTime: "07:15" }));
    zikrListsStore.setState({ isReady: false, lists: [] });

    await expect(zikrListReminderOptions()).resolves.toEqual({
      zikrListReminders: [{ id: timed.id, title: "Commute", time: "07:15" }],
    });
  });
});
