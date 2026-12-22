import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import AdhkarBuilderScreen from "@/app/adhkar-builder";
import { adhkarPlacement } from "@/lib/zikr-lists";
import { customAdhkarStore } from "@/stores/custom-adhkar-store";
import { zikrListsStore } from "@/stores/zikr-lists-store";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { pressToastAction, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithProviders } from "@/test-support/render";
import { resetZikrListsStores } from "@/test-support/store";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/providers/toast-provider", () => ({
  ...require("@/test-support/mocks/toast-provider").toastProviderMock,
  // The builder waits out the Undo window before purging attachments.
  TOAST_ACTION_DURATION_MS: jest.requireActual("@/providers/toast-provider")
    .TOAST_ACTION_DURATION_MS,
}));
jest.mock("@/components/attachments/pdf-preview", () => ({ PdfPreview: () => null }));
jest.mock(
  "react-native-gesture-handler",
  () => require("@/test-support/mocks/gesture-handler").gestureHandlerMock,
);
jest.mock("@/lib/user-media-api", () => ({
  ...jest.requireActual("@/lib/user-media-api"),
  purgeCustomAdhkarAttachments: jest.fn(() => Promise.resolve()),
}));

const check = (name: string) => fireEvent.press(screen.getByRole("checkbox", { name }));
const onlyAdhkar = () => {
  const [item] = customAdhkarStore.getState().items;
  if (!item) throw new Error("expected one personal zikr");
  return item;
};

/** "Show in": one personal zikr, linked into many adhkar lists — never copied. */
describe("Adhkar builder — Show in", () => {
  let listId = "";

  beforeEach(async () => {
    resetExpoRouterMock();
    resetToastMock();
    await resetZikrListsStores();
    customAdhkarStore.setState({ items: [], isReady: true });
    await act(async () => {
      listId = (await zikrListsStore.getState().createList("Commute")).id;
    });
  });

  it("links a new zikr into categories, chosen Salahs and a personal list at once", async () => {
    await renderWithProviders(<AdhkarBuilderScreen />);
    await fireEvent.press(await screen.findByRole("button", { name: "Add adhkar" }));
    await fireEvent.changeText(await screen.findByLabelText("Title"), "Ya Hayyu ya Qayyum");
    await check("Morning adhkar");
    await check("Before sleep");
    await check("After Salah");
    // The Salah choice shows only once After Salah is picked.
    await check("Fajr");
    await check("Isha");
    await check("Commute");
    await fireEvent.press(screen.getAllByRole("button", { name: "Save" }).at(-1) as never);

    await waitFor(() => expect(customAdhkarStore.getState().items).toHaveLength(1));
    const { id } = onlyAdhkar();
    await waitFor(() =>
      expect(adhkarPlacement(id)).toEqual({
        categories: ["morning", "after_prayer", "before_sleep"],
        lists: [listId],
        afterSalahPrayers: ["fajr", "isha"],
      }),
    );
    // Stored once: every list points at the same personal zikr.
    expect(customAdhkarStore.getState().items).toHaveLength(1);
  });

  it("shows the current links when editing and saves the changes", async () => {
    await act(async () => {
      const created = await customAdhkarStore
        .getState()
        .create({ title: "Subhan Allah", arabic: "" });
      await zikrListsStore
        .getState()
        .placeAdhkar(
          created.id,
          { categories: ["morning", "evening"], lists: [listId], afterSalahPrayers: [] },
          3,
        );
    });
    await renderWithProviders(<AdhkarBuilderScreen />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit" }));

    expect(screen.getByRole("checkbox", { name: "Morning adhkar" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Commute" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Before sleep" })).not.toBeChecked();

    await check("Morning adhkar");
    await check("Commute");
    await fireEvent.press(screen.getAllByRole("button", { name: "Save" }).at(-1) as never);

    await waitFor(() =>
      expect(adhkarPlacement(onlyAdhkar().id)).toEqual({
        categories: ["evening"],
        lists: [],
        afterSalahPrayers: [],
      }),
    );
  });

  it("takes a deleted zikr out of every list it was in", async () => {
    await act(async () => {
      const created = await customAdhkarStore
        .getState()
        .create({ title: "Hasbunallah", arabic: "" });
      await zikrListsStore
        .getState()
        .placeAdhkar(
          created.id,
          { categories: ["evening", "after_prayer"], lists: [listId], afterSalahPrayers: ["asr"] },
          1,
        );
    });
    const { id } = onlyAdhkar();
    await renderWithProviders(<AdhkarBuilderScreen />);
    await fireEvent.press(await screen.findByRole("button", { name: "Delete" }));
    await fireEvent.press(screen.getAllByRole("button", { name: "Delete" }).at(-1) as never);

    await waitFor(() =>
      expect(adhkarPlacement(id)).toEqual({ categories: [], lists: [], afterSalahPrayers: [] }),
    );
    expect(zikrListsStore.getState().customizations.after_prayer?.afterSalah ?? {}).toEqual({});
  });

  it("Undo puts a deleted zikr back in each list at its place and count", async () => {
    await act(async () => {
      const { id } = await customAdhkarStore
        .getState()
        .create({ title: "Hasbunallah", arabic: "" });
      await zikrListsStore.getState().editList(listId, (list) => ({
        ...list,
        items: [
          { ref: `custom:${id}`, target: 7 },
          { ref: "zikr:some-builtin", target: 1 },
        ],
      }));
    });
    const listItems = () => zikrListsStore.getState().lists[0]?.items;
    const before = listItems();
    await renderWithProviders(<AdhkarBuilderScreen />);
    await fireEvent.press(await screen.findByRole("button", { name: "Delete" }));
    await fireEvent.press(screen.getAllByRole("button", { name: "Delete" }).at(-1) as never);
    await waitFor(() => expect(listItems()).toEqual([{ ref: "zikr:some-builtin", target: 1 }]));

    // The toast's Undo action.
    await act(async () => pressToastAction());

    await waitFor(() => expect(listItems()).toEqual(before));
    expect(customAdhkarStore.getState().items).toHaveLength(1);
  });
});
