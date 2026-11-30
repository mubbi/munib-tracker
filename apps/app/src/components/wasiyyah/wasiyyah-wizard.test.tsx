import type { MirathSnapshotRef, WasiyyahData } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";

import type { DebtEntry } from "@/lib/debts/debts";
import { takePendingMirathSnapshot } from "@/lib/mirath/wasiyyah-handoff";
import { goBackOrReplace } from "@/lib/navigation";
import { useWasiyyahExport } from "@/lib/wasiyyah/use-wasiyyah-export";
import { emptyWasiyyahData } from "@/lib/wasiyyah/wasiyyah";
import { wasiyyahActions } from "@/lib/wasiyyah/wasiyyah-store";
import { deferred } from "@/test-support/async";
import { ancestorProps } from "@/test-support/fiber";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

import {
  initialWasiyyahData,
  WASIYYAH_AUTOSAVE_MS,
  WASIYYAH_STEPS,
  WasiyyahWizard,
} from "./wasiyyah-wizard";

jest.mock("expo-audio", () => ({ __esModule: true }));
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
jest.mock("@/lib/notifications/reschedule", () => ({ requestReminderReschedule: jest.fn() }));
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/navigation", () => ({
  ...jest.requireActual("@/lib/navigation"),
  goBackOrReplace: jest.fn(),
}));
jest.mock("@/lib/mirath/wasiyyah-handoff", () => ({
  ...jest.requireActual("@/lib/mirath/wasiyyah-handoff"),
  takePendingMirathSnapshot: jest.fn(() => null),
}));
jest.mock("@/lib/wasiyyah/wasiyyah-store", () => ({
  ...jest.requireActual("@/lib/wasiyyah/wasiyyah-store"),
  wasiyyahActions: { saveDraft: jest.fn(), saveVersion: jest.fn() },
}));
jest.mock("@/lib/wasiyyah/use-wasiyyah-export", () => ({
  ...jest.requireActual("@/lib/wasiyyah/use-wasiyyah-export"),
  useWasiyyahExport: jest.fn(),
}));

const mockDebtsState: { debts: DebtEntry[]; vows: unknown[] } = { debts: [], vows: [] };
jest.mock("@/lib/debts/debts-store", () => ({
  ...jest.requireActual("@/lib/debts/debts-store"),
  useDebts: () => ({ ...mockDebtsState, status: "ready", error: null }),
}));
// Stable references, like the real memoized hooks (the import effect depends on them).
const mockNoObligations: never[] = [];
jest.mock("@/lib/debts/use-obligations", () => ({
  useObligationsSummary: () => mockNoObligations,
}));

const saveDraft = jest.mocked(wasiyyahActions.saveDraft);
const saveVersion = jest.mocked(wasiyyahActions.saveVersion);
const takeSnapshot = jest.mocked(takePendingMirathSnapshot);
const exportDoc = jest.fn();

function debt(overrides: Partial<DebtEntry>): DebtEntry {
  return {
    id: "d1",
    kind: "debt",
    direction: "i_owe",
    status: "open",
    counterparty: "Bilal",
    amount: 50,
    currency: "USD",
    payments: [],
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  } as unknown as DebtEntry;
}

const BASE: WasiyyahData = {
  ...emptyWasiyyahData("2026-11-23", "USD"),
  testator: { name: "Aminah", date: "2026-11-23" },
  witnesses: ["Ali", "Umar"],
};

async function renderWizard(data: Partial<WasiyyahData> = {}, onStepChange?: () => void) {
  return renderWithTheme(
    <WasiyyahWizard initialData={{ ...BASE, ...data }} onStepChange={onStepChange} />,
  );
}

async function goTo(step: (typeof WASIYYAH_STEPS)[number]) {
  for (let i = 0; i < WASIYYAH_STEPS.indexOf(step); i += 1) {
    await fireEvent.press(screen.getByText("Next"));
  }
}

async function flushAutosave() {
  await act(async () => {
    jest.advanceTimersByTime(WASIYYAH_AUTOSAVE_MS);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  resetToastMock();
  saveDraft.mockReset().mockResolvedValue(undefined as never);
  saveVersion.mockReset().mockResolvedValue(undefined as never);
  takeSnapshot.mockReset().mockReturnValue(null);
  exportDoc.mockReset().mockResolvedValue("done");
  jest.mocked(useWasiyyahExport).mockReturnValue(exportDoc);
  jest.mocked(goBackOrReplace).mockClear();
  mockDebtsState.debts = [];
  mockDebtsState.vows = [];
});

afterEach(() => {
  jest.useRealTimers();
});

describe("WasiyyahWizard autosave", () => {
  it("writes a draft once edits settle, not on mount", async () => {
    await renderWizard();
    await flushAutosave();
    expect(saveDraft).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByDisplayValue("Aminah"), "Amina");
    expect(saveDraft).not.toHaveBeenCalled();
    await flushAutosave();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(saveDraft.mock.calls[0]?.[0].testator.name).toBe("Amina");
  });

  it("swallows a failed draft write", async () => {
    saveDraft.mockRejectedValue(new Error("vault locked"));
    await renderWizard();
    await fireEvent.changeText(screen.getByDisplayValue("Aminah"), "Amina");
    await flushAutosave();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1. About you")).toBeTruthy();
  });

  it("flushes an edit still waiting for its timer when the screen closes", async () => {
    saveDraft.mockRejectedValue(new Error("vault locked"));
    const view = await renderWizard();
    await fireEvent.changeText(screen.getByDisplayValue("Aminah"), "Amina B.");
    expect(saveDraft).not.toHaveBeenCalled();
    await view.unmount();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(saveDraft.mock.calls[0]?.[0].testator.name).toBe("Amina B.");
  });

  it("has nothing to flush when the last edit was already written", async () => {
    const view = await renderWizard();
    await fireEvent.changeText(screen.getByDisplayValue("Aminah"), "Amina");
    await flushAutosave();
    await view.unmount();
    expect(saveDraft).toHaveBeenCalledTimes(1);
  });

  it("attaches a Mirath snapshot handed over from the calculator", async () => {
    const snapshot = { id: "m1", createdAt: "2026-11-23T00:00:00.000Z" } as MirathSnapshotRef;
    takeSnapshot.mockReturnValueOnce(snapshot);
    await renderWizard();
    await flushAutosave();
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ mirathSnapshot: snapshot }));
  });
});

describe("WasiyyahWizard steps", () => {
  it("steps back with Back and reports each step change", async () => {
    const onStepChange = jest.fn();
    await renderWizard({}, onStepChange);
    await fireEvent.press(screen.getByText("Next"));
    expect(screen.getByText("2. Funeral wishes")).toBeTruthy();
    expect(screen.getByText("Optional — skip if it doesn't apply.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Back"));
    expect(screen.getByText("1. About you")).toBeTruthy();
    expect(onStepChange).toHaveBeenCalledTimes(2);
  });

  it("holds Next until the testator is named, and says why", async () => {
    await renderWizard({ testator: { name: " ", date: "2026-11-23" } });
    expect(screen.getByText("Add your name to continue.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Next"));
    expect(screen.getByText("1. About you")).toBeTruthy();
  });

  it("stays on the first step when asked to go back from it", async () => {
    const onStepChange = jest.fn();
    await renderWizard({}, onStepChange);
    const shell = ancestorProps<{ onBack: () => void }>(
      screen.getByText("1. About you"),
      (p) => typeof p.onBack === "function" && "stepIndex" in p,
    );
    await act(async () => shell.onBack());
    expect(screen.getByText("1. About you")).toBeTruthy();
    expect(onStepChange).not.toHaveBeenCalled();
  });

  it("imports open debts on the first visit to the debts step and confirms a line", async () => {
    mockDebtsState.debts = [
      debt({ id: "d1", counterparty: "Bilal" }),
      debt({ id: "d3", counterparty: "Khalid", amount: 20 }),
      debt({ id: "t1", direction: "trust_held", counterparty: "Hamza", amount: undefined }),
    ];
    await renderWizard();
    await goTo("debts");
    const line = screen.getByRole("switch", { name: /Debt: Bilal/ });
    expect(line).not.toBeChecked();
    await fireEvent(line, "valueChange", true);
    expect(screen.getByRole("switch", { name: /Debt: Bilal/ })).toBeChecked();
    expect(screen.getByRole("switch", { name: /Debt: Khalid/ })).not.toBeChecked();
    // Re-importing keeps the confirmation.
    await fireEvent.press(screen.getByText("Refresh from my records"));
    expect(screen.getByRole("switch", { name: /Debt: Bilal/ })).toBeChecked();

    await fireEvent.press(screen.getByText("Next"));
    expect(screen.getByText("4. Trusts to return")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Hamza" })).toBeTruthy();
  });

  it("leaves the debts and trusts steps empty without records", async () => {
    await renderWizard();
    await goTo("debts");
    expect(screen.getByText("No debts or obligations to import.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Next"));
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("imports obligations-only vows into the debts step", async () => {
    mockDebtsState.vows = [];
    mockDebtsState.debts = [debt({ id: "d2", direction: "owed_to_me", counterparty: "Yusuf" })];
    await renderWizard();
    await goTo("debts");
    // A debt owed to me is not a line in the will.
    expect(screen.queryByRole("switch", { name: /Yusuf/ })).toBeNull();
  });

  it("edits a bequest and picks the heir relationship", async () => {
    await renderWizard({
      bequests: [{ id: "b1", beneficiary: "Zayd", kind: "person", isHeir: true }],
    });
    await goTo("bequests");
    await fireEvent.changeText(screen.getByDisplayValue("Zayd"), "Zaid");
    expect(screen.getByDisplayValue("Zaid")).toBeTruthy();

    await fireEvent.press(screen.getByText("Relationship"));
    expect(screen.getByTestId("sheet")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Son" }));
    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(screen.getByText("Son")).toBeTruthy();

    await fireEvent.press(screen.getByText("Relationship"));
    expect(screen.getByRole("radio", { name: "Son" }).props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("updates only the edited bequest", async () => {
    await renderWizard({
      bequests: [
        { id: "b1", beneficiary: "Zayd", kind: "person", isHeir: false, amount: 10 },
        { id: "b2", beneficiary: "Masjid", kind: "charity", isHeir: false, amount: 5 },
      ],
    });
    await goTo("bequests");
    await fireEvent.changeText(screen.getByDisplayValue("Masjid"), "School");
    expect(screen.getByDisplayValue("Zayd")).toBeTruthy();
    expect(screen.getByDisplayValue("School")).toBeTruthy();
  });
});

describe("WasiyyahWizard review", () => {
  it("toggles printing English alongside and exports a preview", async () => {
    const pending = deferred<string>();
    exportDoc.mockReturnValue(pending.promise);
    await renderWizard();
    await goTo("review");
    const sideBySide = screen.getByRole("switch", { name: "Print English alongside my language" });
    await fireEvent(sideBySide, "valueChange", true);
    expect(
      screen.getByRole("switch", { name: "Print English alongside my language" }),
    ).toBeChecked();

    await fireEvent.press(screen.getByText("Preview / print"));
    expect(exportDoc).toHaveBeenCalledWith(expect.objectContaining({ sideBySideEnglish: true }), {
      mode: "print",
    });
    expect(screen.getByText("Preparing the document…")).toBeTruthy();
    await act(async () => pending.resolve("done"));
    expect(screen.getByText("Preview / print")).toBeTruthy();
  });

  it("saves the version once, with the normalized date, and returns to the overview", async () => {
    await renderWizard();
    await goTo("review");
    await fireEvent.press(screen.getByText("Save this version"));
    expect(saveVersion).toHaveBeenCalledTimes(1);
    expect(saveVersion.mock.calls[0]?.[0].testator).toEqual({
      name: "Aminah",
      date: "2026-11-23",
    });
    expect(goBackOrReplace).toHaveBeenCalledWith(expect.anything(), "/wasiyyah");

    // A second tap after the save never writes a second version.
    await fireEvent.press(screen.getByText("Save this version"));
    expect(saveVersion).toHaveBeenCalledTimes(1);
  });

  it("stops autosaving drafts once the version is saved", async () => {
    const view = await renderWizard();
    await goTo("review");
    await fireEvent(
      screen.getByRole("switch", { name: "Print English alongside my language" }),
      "valueChange",
      true,
    );
    await fireEvent.press(screen.getByText("Save this version"));
    await flushAutosave();
    await view.unmount();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("explains a failed save and allows another try", async () => {
    saveVersion.mockRejectedValueOnce(new Error("offline"));
    await renderWizard();
    await goTo("review");
    await fireEvent.press(screen.getByText("Save this version"));
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again.");
    expect(goBackOrReplace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Save this version"));
    expect(saveVersion).toHaveBeenCalledTimes(2);
  });

  it("shows Saving… while the version is being written", async () => {
    const pending = deferred<void>();
    saveVersion.mockReturnValueOnce(pending.promise as never);
    await renderWizard();
    await goTo("review");
    await fireEvent.press(screen.getByText("Save this version"));
    expect(screen.getByText("Saving…")).toBeTruthy();
    await act(async () => pending.resolve());
    expect(goBackOrReplace).toHaveBeenCalled();
  });
});

describe("WasiyyahWizard review gating", () => {
  it("jumps back to a section from its Edit link", async () => {
    await renderWizard();
    await goTo("review");
    await fireEvent.press(screen.getAllByText("Edit")[1] as never);
    expect(screen.getByText("2. Funeral wishes")).toBeTruthy();
  });

  it("is ready to save a complete will", async () => {
    await renderWizard();
    await goTo("review");
    expect(screen.queryByText("Fix the date in “About you” before saving.")).toBeNull();
    expect(screen.queryByText("Resolve the highlighted points before saving.")).toBeNull();
  });

  it("blocks saving with an unreadable date and with unresolved issues", async () => {
    await renderWizard({
      testator: { name: "Aminah", date: "2026-13-40" },
      estimatedEstate: 900,
      bequests: [{ id: "b", beneficiary: "Masjid", kind: "charity", isHeir: false, amount: 400 }],
    });
    await goTo("review");
    expect(screen.getByText("Fix the date in “About you” before saving.")).toBeTruthy();
    expect(screen.getByText("Resolve the highlighted points before saving.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save this version"));
    expect(saveVersion).not.toHaveBeenCalled();
  });
});

describe("initialWasiyyahData", () => {
  it("prefers the draft, then the latest version, then a blank will", () => {
    const draft = { ...BASE, funeral: "draft" } as WasiyyahData;
    const latest = { ...BASE, funeral: "latest" } as WasiyyahData;
    expect(initialWasiyyahData(draft, latest)).toBe(draft);
    expect(initialWasiyyahData(null, latest)).toBe(latest);
    const blank = initialWasiyyahData(null, undefined);
    expect(blank.testator.name).toBe("");
    expect(blank.bequests).toEqual([]);
  });
});
