import type { MuhasabahConfig, MuhasabahEntry } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { DEFAULT_MUHASABAH_CONFIG } from "@/lib/muhasabah/model";
import { deferred } from "@/test-support/async";
import { makeMuhasabahEntry } from "@/test-support/fixtures/self-review";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

import { MuhasabahFlow } from "./muhasabah-flow";

type VaultStatus = "idle" | "loading" | "ready" | "locked" | "error";

const mockVault: {
  config: MuhasabahConfig;
  entries: MuhasabahEntry[];
  status: VaultStatus;
  error: null;
} = { config: DEFAULT_MUHASABAH_CONFIG, entries: [], status: "ready", error: null };

const mockActions = {
  runRetention: jest.fn(async () => undefined),
  saveEntry: jest.fn(async (_entry: MuhasabahEntry) => undefined),
};

const mockGuard = { visible: false, lastDirty: false, confirm: jest.fn(), cancel: jest.fn() };

jest.mock("@/lib/muhasabah/muhasabah-store", () => ({
  useMuhasabah: () => mockVault,
  muhasabahActions: {
    runRetention: () => mockActions.runRetention(),
    saveEntry: (entry: MuhasabahEntry) => mockActions.saveEntry(entry),
  },
}));
jest.mock("./use-muhasabah-day", () => ({
  useMuhasabahDay: () => ({
    recap: { fardOnTime: 5, fardLate: 0, fardTotal: 5, voluntary: 0, excusedReason: null },
    istighfar: undefined,
  }),
}));
jest.mock("./use-leave-guard", () => ({
  useLeaveGuard: (dirty: boolean) => {
    mockGuard.lastDirty = dirty;
    return mockGuard;
  },
}));
jest.mock("./muhasabah-done", () => ({
  MuhasabahDone: ({ entry, onEdit }: { entry: MuhasabahEntry; onEdit: () => void }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable onPress={onEdit}>
        <Text>{`done ${entry.date}`}</Text>
      </Pressable>
    );
  },
}));
jest.mock("@/components/self-review/vault-state-notice", () => ({
  VaultStateNotice: ({ status }: { status: string }) => {
    const { Text } = require("react-native");
    return <Text>{`vault ${status}`}</Text>;
  },
}));
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

// 21:00 on 2026-11-30 → review night "2026-11-30".
const NOW = new Date(2026, 10, 30, 21, 0);
const TONIGHT = "2026-11-30";

async function setup() {
  await renderWithTheme(<MuhasabahFlow now={NOW} />);
}

const press = (label: string) => fireEvent.press(screen.getByText(label));

async function goToLastStep() {
  for (let i = 0; i < 4; i += 1) await press("Next");
}

beforeEach(() => {
  mockVault.config = DEFAULT_MUHASABAH_CONFIG;
  mockVault.entries = [];
  mockVault.status = "ready";
  mockActions.runRetention.mockReset().mockResolvedValue(undefined);
  mockActions.saveEntry.mockReset().mockImplementation(async (entry) => {
    mockVault.entries = [entry];
  });
  mockGuard.visible = false;
  mockGuard.lastDirty = false;
  mockGuard.confirm.mockClear();
  mockGuard.cancel.mockClear();
  resetToastMock();
});

describe("MuhasabahFlow — vault states", () => {
  afterEach(() => jest.useRealTimers());

  it("reviews the current night when no date is given", async () => {
    jest.useFakeTimers({ now: NOW, advanceTimers: true });
    mockVault.entries = [makeMuhasabahEntry(TONIGHT)];
    await renderWithTheme(<MuhasabahFlow />);
    expect(screen.getByText(`done ${TONIGHT}`)).toBeTruthy();
  });

  it.each(["locked", "error"] as const)("shows the vault notice when %s", async (status) => {
    mockVault.status = status;
    await setup();
    expect(screen.getByText(`vault ${status}`)).toBeTruthy();
    expect(mockActions.runRetention).not.toHaveBeenCalled();
  });

  it("shows a loading placeholder while the vault opens", async () => {
    mockVault.status = "loading";
    await setup();
    expect(screen.getByLabelText("Loading…")).toBeTruthy();
    expect(screen.queryByText("Step 1 of 5")).toBeNull();
  });

  it("runs retention once ready and ignores a failure", async () => {
    mockActions.runRetention.mockRejectedValue(new Error("vault"));
    await setup();
    expect(mockActions.runRetention).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Step 1 of 5")).toBeTruthy();
  });
});

describe("MuhasabahFlow — a new review", () => {
  it("moves between the steps with Next and Back", async () => {
    await setup();
    expect(screen.queryByText("Back")).toBeNull();
    expect(screen.queryByText("Cancel")).toBeNull();
    await press("Next");
    expect(screen.getByText("Step 2 of 5")).toBeTruthy();
    expect(screen.getByText("A few honest questions")).toBeTruthy();
    await press("Back");
    expect(screen.getByText("Your Salah today")).toBeTruthy();
  });

  it("keeps answers and text in the draft, marks it dirty and saves it", async () => {
    await setup();
    expect(mockGuard.lastDirty).toBe(false);
    await press("Next");
    await fireEvent.press(screen.getByLabelText("Did I guard my gaze?: Yes"));
    expect(mockGuard.lastDirty).toBe(true);
    await press("Next");
    await fireEvent.changeText(screen.getByLabelText("Today I'm grateful for"), "Rain");
    await press("Alhamdulillah");
    expect(screen.getByText("Alhamdulillah ✓")).toBeTruthy();
    await press("Next");
    await press("Next");
    await fireEvent.changeText(screen.getByLabelText("Tomorrow I intend to"), "Call my mother");
    await press("Finish");
    expect(mockActions.saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: TONIGHT,
        answers: { gaze: "yes" },
        gratitude: "Rain",
        intention: "Call my mother",
      }),
    );
    expect(mockToast.success).toHaveBeenCalledWith(
      "Saved privately",
      "May Allah accept from you and forgive us all.",
    );
    expect(screen.getByText(`done ${TONIGHT}`)).toBeTruthy();
  });

  it("shows Saving… while the save is in flight", async () => {
    const pending = deferred<undefined>();
    mockActions.saveEntry.mockReturnValue(pending.promise);
    await setup();
    await goToLastStep();
    await press("Finish");
    expect(screen.getByText("Saving…")).toBeTruthy();
    await act(async () => pending.resolve(undefined));
    expect(mockToast.success).toHaveBeenCalled();
  });

  it("reports a failed save and lets the user try again", async () => {
    mockActions.saveEntry.mockRejectedValue(new Error("vault"));
    await setup();
    await goToLastStep();
    await press("Finish");
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again.");
    expect(screen.getByText("Finish")).toBeTruthy();
    expect(screen.getByText("Step 5 of 5")).toBeTruthy();
  });

  it("asks before leaving with unsaved work and lets the leave through on Discard", async () => {
    mockGuard.visible = true;
    await setup();
    expect(screen.getByText("Discard this review?")).toBeTruthy();
    await press("Discard");
    expect(mockGuard.confirm).toHaveBeenCalledTimes(1);
  });

  it("keeps the draft when the leave dialog is dismissed", async () => {
    mockGuard.visible = true;
    await setup();
    await press("Keep writing");
    expect(mockGuard.cancel).toHaveBeenCalledTimes(1);
  });
});

describe("MuhasabahFlow — editing tonight's saved review", () => {
  const SAVED = makeMuhasabahEntry(TONIGHT, { answers: { tongue: "yes" }, durationMs: 60_000 });

  beforeEach(() => {
    mockVault.entries = [SAVED];
  });

  it("shows the done screen, then edits and cancels without changes", async () => {
    await setup();
    await press(`done ${TONIGHT}`);
    expect(screen.getByText("Step 1 of 5")).toBeTruthy();
    expect(mockGuard.lastDirty).toBe(false);
    await press("Cancel");
    expect(screen.getByText(`done ${TONIGHT}`)).toBeTruthy();
    expect(screen.queryByText("Discard this review?")).toBeNull();
  });

  it("asks before cancelling a changed edit, and Discard restores the saved review", async () => {
    await setup();
    await press(`done ${TONIGHT}`);
    await press("Next");
    await fireEvent.press(screen.getByLabelText("Did I guard my gaze?: No"));
    await press("Back");
    await press("Cancel");
    expect(screen.getByText("Discard this review?")).toBeTruthy();
    await press("Discard");
    expect(mockGuard.confirm).not.toHaveBeenCalled();
    expect(screen.getByText(`done ${TONIGHT}`)).toBeTruthy();
    await press(`done ${TONIGHT}`);
    await press("Next");
    expect(screen.getByLabelText("Did I guard my gaze?: No").props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false }),
    );
  });

  it("keeps editing when the cancel dialog is dismissed", async () => {
    await setup();
    await press(`done ${TONIGHT}`);
    await press("Next");
    await fireEvent.press(screen.getByLabelText("Did I guard my gaze?: No"));
    await press("Back");
    await press("Cancel");
    await press("Keep writing");
    expect(screen.queryByText("Discard this review?")).toBeNull();
    expect(screen.getByText("Step 1 of 5")).toBeTruthy();
  });

  it("adds the earlier review time to the saved duration", async () => {
    await setup();
    await press(`done ${TONIGHT}`);
    await goToLastStep();
    await press("Finish");
    const [entry] = mockActions.saveEntry.mock.calls[0] ?? [];
    expect(entry?.durationMs).toBeGreaterThanOrEqual(60_000);
    expect(entry?.answers).toEqual({ tongue: "yes" });
  });
});
