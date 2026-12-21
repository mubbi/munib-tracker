import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { MyZikrListsSection } from "@/components/zikr/my-zikr-lists-section";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests } from "@/lib/zikr";
import { useZikrListsRead, zikrListsStore } from "@/stores/zikr-lists-store";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";
import { resetZikrListsStores } from "@/test-support/store";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

function Section({ counts = {} }: { counts?: Record<string, number> }) {
  const read = useZikrListsRead();
  return <MyZikrListsSection ready read={read} counts={counts} />;
}

afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

beforeEach(async () => {
  __setZikrItemsForTests([buildZikrItem({ id: "m-1", targetCount: 1 })]);
  resetExpoRouterMock();
  resetToastMock();
  await resetZikrListsStores();
});

describe("My lists (Zikr hub)", () => {
  it("creates a named list and opens it in edit mode", async () => {
    await renderWithTheme(<Section />);
    await fireEvent.press(screen.getByRole("button", { name: "New list" }));
    await fireEvent.changeText(
      screen.getByPlaceholderText("e.g. My after-Salah adhkar"),
      "Evening set",
    );
    await fireEvent.press(screen.getByRole("button", { name: "Create list" }));

    const [list] = zikrListsStore.getState().lists;
    expect(list?.title).toBe("Evening set");
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/zikr/list/[id]",
      params: { id: list?.id, edit: "1" },
    });
  });

  it("refuses an empty name", async () => {
    await renderWithTheme(<Section />);
    await fireEvent.press(screen.getByRole("button", { name: "New list" }));
    await fireEvent.press(screen.getByRole("button", { name: "Create list" }));

    expect(screen.getByText("Give your list a name.")).toBeTruthy();
    expect(zikrListsStore.getState().lists).toEqual([]);
  });

  it("tells the user when the list could not be saved", async () => {
    await renderWithTheme(<Section />);
    await fireEvent.press(screen.getByRole("button", { name: "New list" }));
    await fireEvent.changeText(
      screen.getByPlaceholderText("e.g. My after-Salah adhkar"),
      "Evening set",
    );
    // Armed last, so only the list write fails (not start-up bookkeeping writes).
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
    await fireEvent.press(screen.getByRole("button", { name: "Create list" }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again."),
    );
    expect(mockRouter.push).not.toHaveBeenCalled();
    // The unsaved list does not linger in memory either.
    await waitFor(() => expect(zikrListsStore.getState().lists).toEqual([]));
  });

  it("shows each list with today's progress", async () => {
    let id = "";
    await act(async () => {
      id = (await zikrListsStore.getState().createList("Mine", [{ ref: "zikr:m-1", target: 2 }]))
        .id;
    });
    await renderWithTheme(<Section counts={{ [`${id}~zikr:m-1`]: 2 }} />);

    expect(screen.getByText("Mine")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
  });
});
