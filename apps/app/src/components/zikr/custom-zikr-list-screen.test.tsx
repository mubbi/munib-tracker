import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import CustomZikrListScreen from "@/app/zikr/list/[id]";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests } from "@/lib/zikr";
import type { CustomZikrListItem } from "@/lib/zikr-lists";
import { zikrListsStore } from "@/stores/zikr-lists-store";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import {
  mockRouter,
  resetExpoRouterMock,
  setMockSearchParams,
} from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithProviders } from "@/test-support/render";
import { resetTrackerStore, resetZikrListsStores } from "@/test-support/store";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

const ITEMS = [
  buildZikrItem({ id: "m-1", title: "Morning one", targetCount: 3 }),
  buildZikrItem({ id: "e-1", categoryId: "evening", title: "Evening one", targetCount: 1 }),
];

afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

beforeEach(async () => {
  __setZikrItemsForTests(ITEMS);
  resetExpoRouterMock();
  resetToastMock();
  await resetTrackerStore();
  await resetZikrListsStores();
});

async function renderList(items: CustomZikrListItem[], params: Record<string, string> = {}) {
  let id = "";
  await act(async () => {
    await zikrListsStore.getState().load();
    id = (await zikrListsStore.getState().createList("After Salah", items)).id;
  });
  setMockSearchParams({ id, ...params });
  await renderWithProviders(<CustomZikrListScreen />);
  return id;
}

const storedItems = () => zikrListsStore.getState().lists[0]?.items;

describe("custom adhkar list screen", () => {
  it("says so when the list does not exist", async () => {
    await act(async () => {
      await zikrListsStore.getState().load();
    });
    setMockSearchParams({ id: "zlist_gone" });
    await renderWithProviders(<CustomZikrListScreen />);
    expect(await screen.findByText("List not found")).toBeTruthy();
  });

  it("lists its adhkar and starts a session scoped to the list", async () => {
    const id = await renderList([
      { ref: "zikr:e-1", target: 5 },
      { ref: "zikr:m-1", target: 2 },
    ]);
    expect(await screen.findByText("Evening one")).toBeTruthy();
    expect(screen.getByText("Morning one")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Start" }));

    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/zikr/session/[category]",
      params: { category: "anytime", list: id, start: `${id}~zikr:e-1` },
    });
  });

  it("sets and clears the list's daily reminder in edit mode", async () => {
    await renderList([{ ref: "zikr:m-1", target: 1 }], { edit: "1" });
    const reminder = () => zikrListsStore.getState().lists[0]?.reminderTime;

    await fireEvent(
      await screen.findByRole("switch", { name: "Daily reminder" }),
      "valueChange",
      true,
    );
    expect(reminder()).toBe("08:00");
    expect(screen.getByText("Reminder time")).toBeTruthy();

    await fireEvent(screen.getByRole("switch", { name: "Daily reminder" }), "valueChange", false);
    expect(reminder()).toBeUndefined();
    expect(screen.queryByText("Reminder time")).toBeNull();
  });

  it("removes and reorders adhkar in edit mode", async () => {
    await renderList(
      [
        { ref: "zikr:m-1", target: 3 },
        { ref: "zikr:e-1", target: 1 },
      ],
      { edit: "1" },
    );

    await fireEvent.press(await screen.findByLabelText("Move Evening one up"));
    expect(storedItems()?.map((item) => item.ref)).toEqual(["zikr:e-1", "zikr:m-1"]);

    await fireEvent.press(screen.getByLabelText("Remove Morning one"));
    expect(storedItems()).toEqual([{ ref: "zikr:e-1", target: 1 }]);
  });

  it("adds a library zikr with its own default count", async () => {
    await renderList([{ ref: "zikr:e-1", target: 1 }], { edit: "1" });

    await fireEvent.press(await screen.findByRole("button", { name: "Add adhkar" }));
    await fireEvent.press(await screen.findByHintText("Adds Morning one to this list"));

    expect(storedItems()).toEqual([
      { ref: "zikr:e-1", target: 1 },
      { ref: "zikr:m-1", target: 3 },
    ]);
    expect(screen.getByHintText("Evening one is already in this list")).toBeTruthy();
  });

  it("says so when an added zikr could not be saved, and keeps the stored list", async () => {
    await renderList([{ ref: "zikr:e-1", target: 1 }], { edit: "1" });
    await fireEvent.press(await screen.findByRole("button", { name: "Add adhkar" }));
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));

    await act(async () => {
      await fireEvent.press(await screen.findByHintText("Adds Morning one to this list"));
    });

    expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again.");
    expect(storedItems()).toEqual([{ ref: "zikr:e-1", target: 1 }]);
  });
});
