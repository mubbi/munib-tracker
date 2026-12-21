import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { MyZikrListsSection } from "@/components/zikr/my-zikr-lists-section";
import i18n from "@/i18n";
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

function Section({
  counts = {},
  ready = true,
}: {
  counts?: Record<string, number>;
  ready?: boolean;
}) {
  const read = useZikrListsRead();
  return <MyZikrListsSection ready={ready} read={read} counts={counts} />;
}

const t = i18n.t.bind(i18n);

async function seedList(title: string, target = 2): Promise<string> {
  let id = "";
  await act(async () => {
    id = (await zikrListsStore.getState().createList(title, [{ ref: "zikr:m-1", target }])).id;
  });
  return id;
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

  it("shows partial progress and opens the list", async () => {
    const id = await seedList("Mine", 3);
    await renderWithTheme(<Section counts={{ [`${id}~zikr:m-1`]: 1 }} />);

    const row = screen.getByRole("button", { name: /^Mine, / });
    expect(row).toHaveAccessibleName(
      [
        "Mine",
        t("zikr.adhkarCount", { count: 1 }),
        t("zikrSession.progressShort", { completed: 0, total: 1 }),
      ].join(", "),
    );
    await fireEvent.press(row);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/zikr/list/[id]", params: { id } });
  });

  it("shows no progress until the zikr corpus is ready, and names an untitled list", async () => {
    await seedList("");
    await renderWithTheme(<Section ready={false} />);

    expect(screen.getByText(t("zikrLists.listFallbackTitle"))).toBeTruthy();
    expect(screen.queryByText(t("zikr.done"))).toBeNull();
    expect(screen.queryByText(/\/1/)).toBeNull();
  });

  it("starts a new list from the header once lists exist, and can cancel it", async () => {
    await seedList("Mine");
    await renderWithTheme(<Section />);
    expect(screen.queryByText(t("zikrLists.emptyHint"))).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: t("zikrLists.newList") }));
    expect(screen.getByLabelText(t("zikrLists.nameLabel"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: t("common.cancel") }));
    expect(screen.queryByLabelText(t("zikrLists.nameLabel"))).toBeNull();
    expect(zikrListsStore.getState().lists).toHaveLength(1);
  });
});
