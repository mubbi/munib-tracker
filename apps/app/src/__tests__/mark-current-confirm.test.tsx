import { getLocalDateString } from "@munib-tracker/shared/utils";
import { act, fireEvent, screen } from "@testing-library/react-native";

import MarkCurrentDeepLinkScreen from "@/app/mark-current";
import { appLink } from "@/lib/app-links";
import { handleExternalCommand } from "@/lib/external-commands";
import { nativeEnqueueCommand } from "@/lib/external-commands/native-bridge";
import { resolveMarkableObligatoryPrayer } from "@/lib/external-commands/resolve-markable-prayer";
import { trackerStore } from "@/stores/tracker-store";
import {
  mockRouter,
  mockRouterCanDismiss,
  resetExpoRouterMock,
} from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
const mockPinLock = { deferActionsUntilPinUnlock: false };
jest.mock("@/features/pin-lock", () => ({ usePinLock: () => mockPinLock }));
jest.mock("@/lib/external-commands", () => ({
  ...jest.requireActual("@/lib/external-commands"),
  handleExternalCommand: jest.fn(),
}));
jest.mock("@/lib/external-commands/resolve-markable-prayer", () => ({
  ...jest.requireActual("@/lib/external-commands/resolve-markable-prayer"),
  resolveMarkableObligatoryPrayer: jest.fn(),
}));
jest.mock("@/lib/external-commands/native-bridge", () => ({
  ...jest.requireActual("@/lib/external-commands/native-bridge"),
  nativeEnqueueCommand: jest.fn(async () => undefined),
}));

const handle = jest.mocked(handleExternalCommand);
const resolve = jest.mocked(resolveMarkableObligatoryPrayer);
const enqueue = jest.mocked(nativeEnqueueCommand);

const TITLE = "Mark Asr as prayed?";
const CONFIRM = "Mark Asr";
const TRACKER = "/(tabs)/tracker";

/**
 * MOB-SEC-5 (owner decision: "confirm from web links only"). Every URL way in
 * — the HTTPS App Link / universal link, the `munib-tracker://` custom scheme a
 * browser or another app can open, and the web build's own route — renders this
 * screen, so each must show which Salah would be marked and wait for the tap.
 */
const LINK = appLink.markCurrent();
const ENTRY_PATHS = [
  ["the HTTPS App Link on Android", "android", new URL(LINK.httpsUrl).pathname],
  ["the universal link on iOS", "ios", new URL(LINK.httpsUrl).pathname],
  [
    "the custom scheme on Android",
    "android",
    `/${LINK.schemeUrl.replace(/^munib-tracker:\/+/, "")}`,
  ],
  ["the custom scheme on iOS", "ios", `/${LINK.schemeUrl.replace(/^munib-tracker:\/+/, "")}`],
  ["the web route", "web", LINK.path],
] as const;

function seedTracker(overrides: Partial<ReturnType<typeof trackerStore.getState>> = {}) {
  trackerStore.setState({
    isReady: true,
    date: getLocalDateString(new Date()),
    prayerStatus: {},
    excusedReason: null,
    ...overrides,
  });
}

async function openScreen() {
  await renderWithTheme(<MarkCurrentDeepLinkScreen />);
  await act(async () => {});
}

describe("mark-current URL route (MOB-SEC-5)", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    jest.clearAllMocks();
    resetExpoRouterMock();
    resetToastMock();
    mockRouterCanDismiss.mockReturnValue(false);
    mockPinLock.deferActionsUntilPinUnlock = false;
    resolve.mockReturnValue("asr");
    handle.mockResolvedValue({
      ok: true,
      prayerId: "asr",
      date: "2026-11-30",
      previous: "pending",
    });
    seedTracker();
  });

  it.each(ENTRY_PATHS)("never marks on open from %s", async (_label, os, path) => {
    expect(path).toBe("/mark-current");
    onPlatform({ OS: os });
    await openScreen();

    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(
      screen.getByText(
        "This was opened from a link or another app. Nothing is marked unless you confirm.",
      ),
    ).toBeTruthy();
    expect(handle).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it.each(ENTRY_PATHS)("marks once, only after the tap, from %s", async (_label, os) => {
    onPlatform({ OS: os });
    await openScreen();

    const button = screen.getByRole("button", { name: CONFIRM });
    expect(button.props.accessibilityHint).toBe("Marks Asr as prayed in your checklist");
    await fireEvent.press(button);
    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));

    expect(handle).toHaveBeenCalledTimes(1);
    expect(handle).toHaveBeenCalledWith(
      { type: "mark-current-obligatory", source: "deeplink" },
      { defer: false },
    );
    // Marked here, in JS, on every platform (web included) — not via the queue.
    expect(enqueue).not.toHaveBeenCalled();
    expect(mockToast.show).toHaveBeenCalledWith(
      "Asr marked as prayed",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
    );
    expect(mockRouter.replace).toHaveBeenCalledWith(TRACKER);
  });

  it.each(ENTRY_PATHS)("cancel from %s marks nothing", async (_label, os) => {
    onPlatform({ OS: os });
    await openScreen();

    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel.props.accessibilityHint).toBe("Leaves without marking anything");
    await fireEvent.press(cancel);

    expect(handle).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(trackerStore.getState().prayerStatus).toEqual({});
    expect(mockRouter.replace).toHaveBeenCalledWith(TRACKER);
  });

  it("cancel returns to the previous screen when there is one", async () => {
    mockRouterCanDismiss.mockReturnValue(true);
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));

    expect(mockRouter.back).toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
  });

  it("Undo puts the Salah back the way it was", async () => {
    const setOnDate = jest.fn(async () => undefined);
    seedTracker({ setPrayerStatusOnDate: setOnDate } as never);
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    const options = mockToast.show.mock.calls[0]?.[1] as { action: { onPress: () => void } };
    options.action.onPress();
    options.action.onPress();

    expect(setOnDate).toHaveBeenCalledTimes(1);
    expect(setOnDate).toHaveBeenCalledWith("2026-11-30", "asr", "pending");
  });

  it("does nothing while the PIN lock defers actions (confirm again after unlocking)", async () => {
    mockPinLock.deferActionsUntilPinUnlock = true;
    handle.mockResolvedValueOnce("deferred");
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));

    expect(handle).toHaveBeenCalledWith(expect.anything(), { defer: true });
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: CONFIRM })).toBeTruthy();
  });

  it("offers no mark while tracking is paused for an excused period", async () => {
    seedTracker({ excusedReason: "travel" } as never);
    await openScreen();

    expect(screen.getByText("Tracking is paused for this excused period")).toBeTruthy();
    expect(screen.queryByText(CONFIRM)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Open checklist" }));
    expect(handle).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith(TRACKER);
  });

  it("offers no mark when every obligatory Salah is already marked", async () => {
    resolve.mockReturnValue(null);
    await openScreen();

    expect(screen.getByText("All obligatory Salah marked for today")).toBeTruthy();
    expect(screen.queryByText(CONFIRM)).toBeNull();
    expect(handle).not.toHaveBeenCalled();
  });

  it("loads the checklist before working out which Salah is due", async () => {
    const load = jest.fn(async () => {
      seedTracker();
    });
    trackerStore.setState({ isReady: false, load } as never);
    await openScreen();

    expect(load).toHaveBeenCalled();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });
});
