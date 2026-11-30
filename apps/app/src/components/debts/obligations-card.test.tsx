import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import type { VowEntry } from "@/lib/debts/debts";
import { debtsActions } from "@/lib/debts/debts-store";
import type { ObligationLine } from "@/lib/debts/obligations";
import { makeVow } from "@/lib/debts/test-fixtures";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

import { ObligationsCard } from "./obligations-card";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/debts/debts-store", () => ({
  debtsActions: {
    addVow: jest.fn(async () => undefined),
    setVowFulfilled: jest.fn(async () => undefined),
    deleteVow: jest.fn(async () => undefined),
  },
}));

const addVow = debtsActions.addVow as jest.Mock;
const setVowFulfilled = debtsActions.setVowFulfilled as jest.Mock;
const deleteVow = debtsActions.deleteVow as jest.Mock;

const vow = makeVow;

function renderCard(obligations: ObligationLine[] = [], vows: VowEntry[] = []) {
  return renderWithTheme(<ObligationsCard obligations={obligations} vows={vows} />);
}

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetToastMock();
});

describe("ObligationsCard — obligation lines", () => {
  it("says nothing is outstanding when only a vows line is present", async () => {
    await renderCard([{ id: "vows", count: 2, route: "/debts" }]);
    expect(
      screen.getByText("Nothing outstanding in your Qaza, zakat or fidyah records."),
    ).toBeTruthy();
  });

  it("shows counts (defaulting to 0) and opens the line's route", async () => {
    await renderCard([
      { id: "qaza_salah", count: 12, route: "/qaza" },
      { id: "qaza_fast", route: "/qaza/roza" },
    ]);
    expect(screen.getByText("12 outstanding")).toBeTruthy();
    expect(screen.getByText("0 outstanding")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Qaza Salah to make up. 12 outstanding"));
    expect(mockRouter.push).toHaveBeenCalledWith("/qaza");
  });

  it("falls back to a count when an amount has no currency", async () => {
    await renderCard([{ id: "fidyah", amount: 50, count: 3, route: "/fidyah" }]);
    expect(screen.getByText("3 outstanding")).toBeTruthy();
  });

  it("shows plain money for non-zakat lines and zakat without a basis", async () => {
    await renderCard([
      { id: "kaffarah", amount: 40, currency: "USD", route: "/fidyah" },
      { id: "zakat", amount: 250, currency: "USD", route: "/zakat" },
    ]);
    expect(screen.getByText("$40")).toBeTruthy();
    expect(screen.getByText("$250")).toBeTruthy();
  });

  it.each([
    [false, "$250 · nisab: Gold"],
    [true, "$250 · all views, nisab: Lower of gold and silver (as on the Zakat screen)"],
  ])("names the zakat nisab basis (all views: %s)", async (allViews, text) => {
    await renderCard([
      {
        id: "zakat",
        amount: 250,
        currency: "USD",
        route: "/zakat",
        zakatBasis: allViews ? "lower" : "gold",
        zakatAllViews: allViews,
      },
    ]);
    expect(screen.getByText(text)).toBeTruthy();
  });
});

describe("ObligationsCard — vows", () => {
  it("toggles an open vow to fulfilled and a fulfilled one back", async () => {
    await renderCard([], [vow(), vow({ id: "v2", text: "Give sadaqah", fulfilled: true })]);
    expect(screen.getByText("☐ Fast three days")).toBeTruthy();
    expect(screen.getByText("☑ Give sadaqah")).toBeTruthy();
    expect(screen.getByLabelText("Give sadaqah").props.accessibilityState).toMatchObject({
      checked: true,
    });

    await fireEvent.press(screen.getByLabelText("Fast three days"));
    expect(setVowFulfilled).toHaveBeenCalledWith("v1", true);
    await fireEvent.press(screen.getByLabelText("Give sadaqah"));
    expect(setVowFulfilled).toHaveBeenCalledWith("v2", false);
  });

  it("adds the typed vow from the button and from the keyboard, clearing the field", async () => {
    await renderCard();
    const input = screen.getByLabelText("Add a vow");
    await fireEvent.changeText(input, "Pray 2 rak'ah");
    await fireEvent.press(screen.getByText("Add"));
    expect(addVow).toHaveBeenCalledWith("Pray 2 rak'ah");
    expect(screen.getByLabelText("Add a vow").props.value).toBe("");

    await fireEvent.changeText(screen.getByLabelText("Add a vow"), "Visit the sick");
    await fireEvent(screen.getByLabelText("Add a vow"), "submitEditing");
    expect(addVow).toHaveBeenLastCalledWith("Visit the sick");
  });

  it("shows a toast when a vow change can't be stored", async () => {
    addVow.mockRejectedValueOnce(new Error("vault locked"));
    await renderCard();
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
  });

  it("asks before deleting a vow and deletes it only on confirm", async () => {
    await renderCard([], [vow()]);
    expect(screen.queryByText("Remove this vow?")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Delete vow"));
    expect(screen.getByText("Remove this vow?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Remove"));
    expect(deleteVow).toHaveBeenCalledWith("v1");
    expect(screen.queryByText("Remove this vow?")).toBeNull();
  });

  it("closes the dialog without deleting when dismissed", async () => {
    await renderCard([], [vow()]);
    await fireEvent.press(screen.getByLabelText("Delete vow"));
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByText("Remove this vow?")).toBeNull();
    expect(deleteVow).not.toHaveBeenCalled();
  });
});
