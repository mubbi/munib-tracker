import { fireEvent, screen } from "@testing-library/react-native";

import { takePendingMirathSnapshot } from "@/lib/mirath/wasiyyah-handoff";
import { preferencesStore } from "@/stores/preferences-store";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetVaultTestState } from "@/test-support/mocks/vault";
import { usePlatformSwitch } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { MirathCalculator } from "./mirath-calculator";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);
// The PIN provider is app-level; the debts prefill only needs the unlock hook.
jest.mock("@/components/vault", () => ({
  useRequireVaultUnlock: () => ({ requireVaultUnlock: async () => true, unlockPrompt: null }),
}));

beforeEach(async () => {
  await resetVaultTestState();
});

describe("MirathCalculator", () => {
  it("shows the scholar disclaimer and the out-of-scope list up front", async () => {
    await renderWithTheme(<MirathCalculator />);
    expect(screen.getByText(/confirm with a qualified scholar/i)).toBeTruthy();
    expect(screen.getByText("Not covered — consult a scholar")).toBeTruthy();
  });

  it("walks the wizard and shows the four-school comparison in all-views mode", async () => {
    await renderWithTheme(<MirathCalculator />);
    // deceased → spouse
    await fireEvent.press(screen.getByText("Next"));
    expect(screen.getByText("Spouse")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/increase.*Wife/i));
    // spouse → children → (son's children) → parents …
    await fireEvent.press(screen.getByText("Next"));
    await fireEvent.press(screen.getByLabelText(/increase.*^Son$|increase Son/i));
    for (let i = 0; i < 8 && !screen.queryByText("Before the results"); i += 1) {
      await fireEvent.press(screen.getByText("Next"));
    }
    expect(screen.getByText("Before the results")).toBeTruthy();
    await fireEvent(screen.getByLabelText("I have counted only these heirs"), "valueChange", true);
    await fireEvent.press(screen.getByText("Show shares"));
    expect(screen.getByText("The four schools side by side")).toBeTruthy();
    expect(screen.getAllByText("1/8").length).toBeGreaterThan(0);
    expect(screen.getAllByText("7/8").length).toBeGreaterThan(0);
  });
});

describe("MirathCalculator (navigation, school modes and wasiyyah hand-off)", () => {
  const onPlatform = usePlatformSwitch();

  // Hydrate once so the theme provider's start-up load never overwrites seeded preferences.
  beforeAll(() => preferencesStore.getState().load());

  beforeEach(() => {
    resetExpoRouterMock();
    takePendingMirathSnapshot();
  });
  afterEach(() => resetPreferences());

  /** Spouse step: one wife (or husband), then on to the confirmation and the results. */
  async function showShares(spouse: RegExp = /increase.*Wife/i) {
    await fireEvent.press(screen.getByText("Next"));
    await fireEvent.press(screen.getByLabelText(spouse));
    for (let i = 0; i < 10 && !screen.queryByText("Before the results"); i += 1) {
      await fireEvent.press(screen.getByText("Next"));
    }
    await fireEvent(screen.getByLabelText("I have counted only these heirs"), "valueChange", true);
    await fireEvent.press(screen.getByText("Show shares"));
  }

  it("stays on the first step on Back and returns to it from the second", async () => {
    await renderWithTheme(<MirathCalculator />);
    await fireEvent.press(screen.getByText("Back"));
    expect(screen.getByText("Who passed away?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Next"));
    expect(screen.getByText("Spouse")).toBeTruthy();
    await fireEvent.press(screen.getByText("Back"));
    expect(screen.getByText("Who passed away?")).toBeTruthy();
  });

  it("asks about a husband once the deceased is a woman", async () => {
    await renderWithTheme(<MirathCalculator />);
    await fireEvent.press(screen.getByText("Woman"));
    await fireEvent.press(screen.getByText("Next"));
    expect(screen.getByLabelText(/increase.*Husband/i)).toBeTruthy();
    expect(screen.queryByLabelText(/increase.*Wife/i)).toBeNull();
  });

  it("with a chosen school hides the four-school intro and toggles the comparison", async () => {
    await setPreferences({ madhhab: "hanafi" });
    await renderWithTheme(<MirathCalculator />);
    await showShares();
    expect(screen.queryByText(/You chose to see all views/)).toBeNull();
    expect(screen.queryByText("The four schools side by side")).toBeNull();
    await fireEvent.press(screen.getByText("Compare all four schools"));
    expect(screen.getByText("The four schools side by side")).toBeTruthy();
    await fireEvent.press(screen.getByText("Hide the comparison"));
    expect(screen.queryByText("The four schools side by side")).toBeNull();
  });

  it("shows amounts once an estate is entered", async () => {
    await setPreferences({ madhhab: "hanafi", defaultCurrency: "USD" });
    await renderWithTheme(<MirathCalculator />);
    await fireEvent.press(screen.getByRole("button", { name: "Estate (optional)" }));
    await fireEvent.changeText(screen.getByLabelText("Total estate"), "800");
    await showShares(/increase.*Wife/i);
    expect(screen.getByText(/Shared among the heirs: \$800/)).toBeTruthy();
  });

  it("attaches the browsed school's shares to the wasiyyah in all-views mode", async () => {
    await renderWithTheme(<MirathCalculator fromWasiyyah />);
    await showShares();
    expect(
      screen.getByText("The Hanafi shares shown above will be attached, labeled with the school."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText("Attach to my wasiyyah"));
    expect(takePendingMirathSnapshot()).toEqual(expect.objectContaining({ school: "hanafi" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/wasiyyah/edit");
  });

  it("offers the attach button without the school caption when a school is chosen", async () => {
    await setPreferences({ madhhab: "shafii" });
    await renderWithTheme(<MirathCalculator fromWasiyyah />);
    await showShares();
    expect(screen.queryByText(/will be attached, labeled with the school/)).toBeNull();
    expect(screen.getByText("Attach to my wasiyyah")).toBeTruthy();
  });

  it("has no attach button when no listed heir is present", async () => {
    await renderWithTheme(<MirathCalculator fromWasiyyah />);
    for (let i = 0; i < 10 && !screen.queryByText("Before the results"); i += 1) {
      await fireEvent.press(screen.getByText("Next"));
    }
    await fireEvent(screen.getByLabelText("I have counted only these heirs"), "valueChange", true);
    await fireEvent.press(screen.getByText("Show shares"));
    expect(screen.getByText(/None of the listed heirs is present/)).toBeTruthy();
    expect(screen.queryByText("Attach to my wasiyyah")).toBeNull();
  });

  it("has no estate form on TV", async () => {
    onPlatform({ isTV: true });
    await renderWithTheme(<MirathCalculator />);
    expect(screen.queryByText("Estate (optional)")).toBeNull();
  });
});
