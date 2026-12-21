import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { AddZikrSheet } from "@/components/zikr/add-zikr-sheet";
import i18n from "@/i18n";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests } from "@/lib/zikr";
import { customAdhkarStore } from "@/stores/custom-adhkar-store";
import { buildCustomAdhkar, buildZikrItem } from "@/test-support/fixtures/zikr";
import { resetSpeechToTextMock } from "@/test-support/mocks/speech-to-text";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";
import { resetZikrListsStores } from "@/test-support/store";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/hooks/use-speech-to-text",
  () => require("@/test-support/mocks/speech-to-text").speechToTextMock,
);

const t = i18n.t.bind(i18n);

const LIBRARY = [
  buildZikrItem({ id: "m-1", title: "Morning glory" }),
  buildZikrItem({ id: "e-1", categoryId: "evening", title: "Evening refuge" }),
];
const MINE = [
  buildCustomAdhkar({ id: "adhkar-1", title: "Grandmother's dua", reference: "Family" }),
  buildCustomAdhkar({ id: "adhkar-2", title: "Travel set" }),
];

const addButton = (title: string) => screen.getByHintText(t("zikrLists.addHint", { title }));
const search = (query: string) =>
  fireEvent.changeText(screen.getByPlaceholderText(t("zikr.searchPlaceholder")), query);
const openTab = (key: "tabLibrary" | "tabMine" | "tabNew") =>
  fireEvent.press(screen.getByRole("radio", { name: t(`zikrLists.${key}`) }));

async function renderSheet({
  onAdd = jest.fn(),
  onClose = jest.fn(),
  presentRefs = new Set<string>(),
}: {
  onAdd?: jest.Mock;
  onClose?: jest.Mock;
  presentRefs?: Set<string>;
} = {}) {
  await renderWithTheme(
    <AddZikrSheet visible onClose={onClose} onAdd={onAdd} presentRefs={presentRefs} />,
  );
  return { onAdd, onClose };
}

afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

beforeEach(async () => {
  __setZikrItemsForTests(LIBRARY);
  resetToastMock();
  resetSpeechToTextMock();
  await resetZikrListsStores();
});

describe("AddZikrSheet — library", () => {
  it("lists built-in adhkar with their set and adds one", async () => {
    const { onAdd } = await renderSheet();
    expect(screen.getByText("Morning glory")).toBeTruthy();
    expect(screen.getByText(t("zikrCat.evening"))).toBeTruthy();

    await fireEvent.press(addButton("Evening refuge"));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(["zikr:e-1"]));
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("marks adhkar already in the list as added", async () => {
    await renderSheet({ presentRefs: new Set(["zikr:m-1"]) });
    const added = screen.getByHintText(t("zikrLists.alreadyAddedHint", { title: "Morning glory" }));
    expect(added).toHaveAccessibleName(t("zikrLists.added"));
    expect(added).toBeDisabled();
    expect(addButton("Evening refuge")).toHaveAccessibleName(t("zikrLists.add"));
  });

  it("narrows the library by search and says when nothing matches", async () => {
    await renderSheet();
    await search("Evening");
    expect(screen.getByText("Evening refuge")).toBeTruthy();
    expect(screen.queryByText("Morning glory")).toBeNull();

    await search("zzzzqqq");
    expect(screen.getByText(t("zikr.noResults"))).toBeTruthy();
  });

  it("says so when the list could not be saved", async () => {
    const onAdd = jest.fn().mockRejectedValue(new Error("disk full"));
    await renderSheet({ onAdd });
    await fireEvent.press(addButton("Morning glory"));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t("common.saveFailed")));
  });
});

describe("AddZikrSheet — my adhkar", () => {
  it("explains how to write one when there are none", async () => {
    await renderSheet();
    await openTab("tabMine");
    expect(screen.getByText(t("customAdhkar.emptyTitle"))).toBeTruthy();
    expect(screen.getByText(t("zikrLists.mineEmptyDesc"))).toBeTruthy();
  });

  it("lists the user's adhkar with their reference and adds one", async () => {
    await act(async () => customAdhkarStore.setState({ items: MINE, isReady: true }));
    const { onAdd } = await renderSheet();
    await openTab("tabMine");
    expect(screen.getByText("Family")).toBeTruthy();

    await fireEvent.press(addButton("Travel set"));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(["custom:adhkar-2"]));
  });

  it("searches the user's adhkar and says when nothing matches", async () => {
    await act(async () => customAdhkarStore.setState({ items: MINE, isReady: true }));
    await renderSheet();
    await openTab("tabMine");
    await search("Travel");
    expect(screen.getByText("Travel set")).toBeTruthy();
    expect(screen.queryByText("Grandmother's dua")).toBeNull();

    await search("zzzzqqq");
    expect(screen.getByText(t("customAdhkar.noResults"))).toBeTruthy();
    expect(screen.queryByText(t("zikrLists.mineEmptyDesc"))).toBeNull();
  });
});

describe("AddZikrSheet — new zikr", () => {
  const saveAndAdd = () =>
    fireEvent.press(screen.getByRole("button", { name: t("zikrLists.saveAndAdd") }));
  const typeTitle = (title: string) =>
    fireEvent.changeText(screen.getByLabelText(t("customAdhkar.field.title")), title);

  it("hides the search field on the form", async () => {
    await renderSheet();
    await openTab("tabNew");
    expect(screen.queryByPlaceholderText(t("zikr.searchPlaceholder"))).toBeNull();
  });

  it("requires a title", async () => {
    const { onAdd } = await renderSheet();
    await openTab("tabNew");
    await saveAndAdd();
    expect(screen.getByText(t("customAdhkar.titleRequired"))).toBeTruthy();
    expect(onAdd).not.toHaveBeenCalled();
    expect(customAdhkarStore.getState().items).toEqual([]);
  });

  it("saves to My adhkar, adds it to the list and clears the form", async () => {
    const { onAdd } = await renderSheet();
    await openTab("tabNew");
    await typeTitle("Before sleep");
    await saveAndAdd();

    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(
        t("zikrLists.addedToast", { title: "Before sleep" }),
      ),
    );
    const [created] = customAdhkarStore.getState().items;
    expect(onAdd).toHaveBeenCalledWith([`custom:${created?.id}`]);
    expect(screen.queryByDisplayValue("Before sleep")).toBeNull();
  });

  it("saves from the keyboard's return key on the last field", async () => {
    const { onAdd } = await renderSheet();
    await openTab("tabNew");
    await typeTitle("From keyboard");
    await fireEvent(screen.getByLabelText(t("customAdhkar.field.reference")), "submitEditing");
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
  });

  it("keeps the form when the zikr could not be saved", async () => {
    const { onAdd } = await renderSheet();
    await openTab("tabNew");
    await typeTitle("Unsaved");
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
    await saveAndAdd();

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t("customAdhkar.saveFailed")));
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Unsaved")).toBeTruthy();
  });

  it("clears the form without saying added when the list rejects it", async () => {
    const onAdd = jest.fn().mockRejectedValue(new Error("list write failed"));
    await renderSheet({ onAdd });
    await openTab("tabNew");
    await typeTitle("Orphan");
    await saveAndAdd();

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t("common.saveFailed")));
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue("Orphan")).toBeNull();
    expect(customAdhkarStore.getState().items.map((item) => item.title)).toEqual(["Orphan"]);
  });
});

describe("AddZikrSheet — closing", () => {
  it("closes from Done and resets the search", async () => {
    const onClose = jest.fn();
    const { rerender } = await renderWithTheme(
      <AddZikrSheet visible onClose={onClose} onAdd={jest.fn()} presentRefs={new Set()} />,
    );
    await search("Evening");
    await fireEvent.press(screen.getByRole("button", { name: t("common.done") }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender(
      <AddZikrSheet visible onClose={onClose} onAdd={jest.fn()} presentRefs={new Set()} />,
    );
    expect(screen.getByPlaceholderText(t("zikr.searchPlaceholder")).props.value).toBe("");
    expect(screen.getByText("Morning glory")).toBeTruthy();
  });

  it("closes when the sheet is dismissed", async () => {
    const { onClose } = await renderSheet();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
