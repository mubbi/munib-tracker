import { act, fireEvent, screen } from "@testing-library/react-native";

import { familyTiesActions, type RelativeRecord } from "@/lib/family-ties/family-ties-store";
import { deferred } from "@/test-support/async";
import {
  mockRouter,
  mockRouterCanDismiss,
  resetExpoRouterMock,
} from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

import { RelativeForm } from "./relative-form";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/components/vault", () => ({ VaultUnlockSheet: () => null }));

const mockVault: {
  status: "idle" | "loading" | "ready" | "locked" | "error";
  relative: RelativeRecord | undefined;
} = { status: "ready", relative: undefined };

jest.mock("@/lib/family-ties/family-ties-store", () => ({
  useFamilyTies: () => ({ status: mockVault.status, error: null }),
  useRelative: (id: string | undefined) =>
    id && mockVault.relative?.id === id ? mockVault.relative : undefined,
  familyTiesActions: {
    addRelative: jest.fn(async () => "rel_new"),
    updateRelative: jest.fn(async () => undefined),
    removeRelative: jest.fn(async () => undefined),
  },
}));

const actions = jest.mocked(familyTiesActions);

const EXISTING = {
  id: "rel_1",
  updatedAt: "2026-11-01T00:00:00.000Z",
  type: "relative",
  name: "Yusuf",
  kinship: "sibling",
  cadenceDays: 14,
  phone: "+44 20 7946 0000",
  notes: "Call after Jumu'ah",
  createdAt: "2026-10-01T00:00:00.000Z",
} as RelativeRecord;

async function renderForm(
  props: { id?: string; onCancel?: () => void } = {},
  onDirtyChange = jest.fn(),
) {
  await renderWithTheme(
    <RelativeForm id={props.id} onDirtyChange={onDirtyChange} onCancel={props.onCancel} />,
  );
  return { onDirtyChange };
}

beforeEach(() => {
  resetExpoRouterMock();
  mockRouterCanDismiss.mockReturnValue(false);
  resetToastMock();
  mockVault.status = "ready";
  mockVault.relative = undefined;
  actions.addRelative.mockReset().mockResolvedValue("rel_new");
  actions.updateRelative.mockReset().mockResolvedValue(undefined);
  actions.removeRelative.mockReset().mockResolvedValue(undefined);
});

describe("RelativeForm — vault states", () => {
  it("shows the locked notice instead of the form", async () => {
    mockVault.status = "locked";
    await renderForm();
    expect(screen.getByText("Your private journals are locked on this device")).toBeTruthy();
    expect(screen.queryByLabelText("Name")).toBeNull();
  });

  it("shows the vault notice on a storage error", async () => {
    mockVault.status = "error";
    await renderForm();
    expect(screen.getByText("Your private journals are locked on this device")).toBeTruthy();
  });

  it("renders nothing while the vault is still loading", async () => {
    mockVault.status = "loading";
    await renderForm();
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.queryByText("Your private journals are locked on this device")).toBeNull();
  });

  it("a stale edit link shows 'not found' and Cancel leaves for the list", async () => {
    await renderForm({ id: "rel_gone" });
    expect(screen.getByText("This relative is no longer in your list.")).toBeTruthy();
    expect(screen.queryByLabelText("Name")).toBeNull();
    await fireEvent.press(screen.getByText("Cancel"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/family-ties");
  });
});

describe("RelativeForm — adding", () => {
  it("starts clean with Save disabled until a name is typed", async () => {
    const { onDirtyChange } = await renderForm();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText("Delete")).toBeNull();
    await fireEvent.press(screen.getByText("Save"));
    expect(actions.addRelative).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("Name"), "Amina");
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("kinship sets the default cadence until the cadence is chosen by hand", async () => {
    await renderForm();
    expect(screen.getByLabelText("Keep in touch every: 2 days")).toBeSelected();
    await fireEvent.press(screen.getByLabelText("Relationship: Cousin"));
    expect(screen.getByLabelText("Keep in touch every: 60 days")).toBeSelected();

    await fireEvent.press(screen.getByLabelText("Keep in touch every: 7 days"));
    await fireEvent.press(screen.getByLabelText("Relationship: Other relative"));
    // The hand-picked cadence (7) survives the kinship change.
    expect(screen.getByLabelText("Keep in touch every: 7 days")).toBeSelected();
    expect(screen.getByLabelText("Keep in touch every: 90 days")).not.toBeSelected();

    await fireEvent.press(screen.getByLabelText("Increase Keep in touch every"));
    expect(screen.getByText("8 days")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Decrease Keep in touch every"));
    await fireEvent.press(screen.getByLabelText("Decrease Keep in touch every"));
    expect(screen.getByText("6 days")).toBeTruthy();
  });

  it("flags a phone number that is too short", async () => {
    await renderForm();
    expect(screen.queryByText("This number looks too short to call or message.")).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Phone number (optional)"), "12");
    expect(screen.getByText("This number looks too short to call or message.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Phone number (optional)"), "   ");
    expect(screen.queryByText("This number looks too short to call or message.")).toBeNull();
  });

  it("deceased hides the cadence and pause controls", async () => {
    await renderForm();
    expect(screen.getByLabelText("Pause reminders for this person")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Has passed away (remember in dua)"));
    expect(screen.queryByLabelText("Pause reminders for this person")).toBeNull();
    expect(screen.queryByText("Keep in touch every")).toBeNull();
  });

  it("saves the new relative and goes back", async () => {
    await renderForm();
    await fireEvent.changeText(screen.getByLabelText("Name"), "Amina");
    await fireEvent.changeText(screen.getByLabelText("Notes (optional)"), "Likes dates");
    await fireEvent.press(screen.getByLabelText("Pause reminders for this person"));
    await fireEvent.press(screen.getByText("Save"));
    expect(actions.addRelative).toHaveBeenCalledWith({
      name: "Amina",
      kinship: "mother",
      cadenceDays: 2,
      notes: "Likes dates",
      paused: true,
    });
    expect(mockRouter.replace).toHaveBeenCalledWith("/family-ties");
  });

  it("ignores a second tap while saving and shows 'Saving…'", async () => {
    const pending = deferred<string>();
    actions.addRelative.mockReturnValue(pending.promise);
    await renderForm();
    await fireEvent.changeText(screen.getByLabelText("Name"), "Amina");
    await fireEvent.press(screen.getByText("Save"));
    expect(screen.getByText("Saving…")).toBeTruthy();
    await fireEvent.press(screen.getByText("Saving…"));
    expect(actions.addRelative).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve("rel_new");
    });
    expect(mockRouter.replace).toHaveBeenCalledWith("/family-ties");
  });

  it("a failed save unlocks the form and shows the save-failed toast", async () => {
    actions.addRelative.mockRejectedValue(new Error("vault locked"));
    await renderForm();
    await fireEvent.changeText(screen.getByLabelText("Name"), "Amina");
    await fireEvent.press(screen.getByText("Save"));
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again.");
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(screen.getByText("Save")).toBeTruthy();
    // Unlocked: a retry goes through.
    actions.addRelative.mockResolvedValue("rel_new");
    await fireEvent.press(screen.getByText("Save"));
    expect(actions.addRelative).toHaveBeenCalledTimes(2);
  });

  it("Cancel defaults to leaving; a screen-provided handler wins", async () => {
    await renderForm();
    await fireEvent.press(screen.getByText("Cancel"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/family-ties");
  });

  it("Cancel calls the screen's handler when given", async () => {
    const onCancel = jest.fn();
    await renderForm({ onCancel });
    await fireEvent.press(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("RelativeForm — editing", () => {
  beforeEach(() => {
    mockVault.relative = EXISTING;
  });

  it("loads the record's values and isn't dirty until edited", async () => {
    const { onDirtyChange } = await renderForm({ id: "rel_1" });
    expect(screen.getByLabelText("Name").props.value).toBe("Yusuf");
    expect(screen.getByLabelText("Phone number (optional)").props.value).toBe("+44 20 7946 0000");
    expect(screen.getByLabelText("Notes (optional)").props.value).toBe("Call after Jumu'ah");
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);

    // Loaded cadence counts as hand-picked: kinship no longer resets it.
    await fireEvent.press(screen.getByLabelText("Relationship: Cousin"));
    expect(screen.getByLabelText("Keep in touch every: 14 days")).toBeSelected();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("updates the existing record and goes back (dismissing when possible)", async () => {
    mockRouterCanDismiss.mockReturnValue(true);
    await renderForm({ id: "rel_1" });
    await fireEvent.changeText(screen.getByLabelText("Name"), "Yusuf A.");
    await fireEvent.press(screen.getByText("Save"));
    expect(actions.updateRelative).toHaveBeenCalledWith(
      "rel_1",
      expect.objectContaining({ name: "Yusuf A.", kinship: "sibling", cadenceDays: 14 }),
    );
    expect(actions.addRelative).not.toHaveBeenCalled();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("Delete asks first; Cancel in the dialog keeps the record", async () => {
    await renderForm({ id: "rel_1" });
    await fireEvent.press(screen.getByText("Delete"));
    expect(screen.getByText("Delete this relative?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByText("Delete this relative?")).toBeNull();
    expect(actions.removeRelative).not.toHaveBeenCalled();
  });

  it("confirming Delete removes the relative and leaves", async () => {
    await renderForm({ id: "rel_1" });
    await fireEvent.press(screen.getByText("Delete"));
    const deleteButtons = screen.getAllByText("Delete");
    await fireEvent.press(deleteButtons[deleteButtons.length - 1]);
    expect(actions.removeRelative).toHaveBeenCalledWith("rel_1");
    expect(mockRouter.replace).toHaveBeenCalledWith("/family-ties");
  });

  it("a failed delete stays on the form with the save-failed toast", async () => {
    actions.removeRelative.mockRejectedValue(new Error("locked"));
    await renderForm({ id: "rel_1" });
    await fireEvent.press(screen.getByText("Delete"));
    const deleteButtons = screen.getAllByText("Delete");
    await fireEvent.press(deleteButtons[deleteButtons.length - 1]);
    expect(actions.removeRelative).toHaveBeenCalledWith("rel_1");
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again.");
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});
