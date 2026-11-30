import { getLocalDateString } from "@munib-tracker/shared/utils";
import { act, fireEvent, screen } from "@testing-library/react-native";

import MarkCurrentDeepLinkScreen from "@/app/mark-current";
import { handleExternalCommand } from "@/lib/external-commands";
import { resolveMarkableObligatoryPrayer } from "@/lib/external-commands/resolve-markable-prayer";
import { trackerStore } from "@/stores/tracker-store";
import { deferred } from "@/test-support/async";
import {
  mockRouter,
  mockRouterCanDismiss,
  resetExpoRouterMock,
} from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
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

/**
 * MOB-SEC-5 edges on top of `mark-current-confirm.test.tsx`: anything that
 * can open a URL lands on this screen, so it must never mark on open, mark at
 * most once per visit (even with taps racing the write), and leave cleanly.
 */

type CommandResult = Awaited<ReturnType<typeof handleExternalCommand>>;

const handle = jest.mocked(handleExternalCommand);
const resolve = jest.mocked(resolveMarkableObligatoryPrayer);

const CONFIRM = "Mark Asr";
const TRACKER = "/(tabs)/tracker";

function seedTracker(overrides: Record<string, unknown> = {}) {
  trackerStore.setState({
    isReady: true,
    date: getLocalDateString(new Date()),
    prayerStatus: {},
    excusedReason: null,
    ...overrides,
  } as never);
}

async function openScreen() {
  const utils = await renderWithTheme(<MarkCurrentDeepLinkScreen />);
  await act(async () => {});
  return utils;
}

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetToastMock();
  mockRouterCanDismiss.mockReturnValue(false);
  mockPinLock.deferActionsUntilPinUnlock = false;
  resolve.mockReturnValue("asr");
  handle.mockResolvedValue({ ok: true, prayerId: "asr", date: "2026-11-30", previous: "pending" });
  seedTracker();
});

describe("mark-current - act once on confirm", () => {
  it("marks once when taps race the pending write", async () => {
    const pending = deferred<CommandResult>();
    handle.mockReturnValueOnce(pending.promise);
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    expect(handle).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ ok: true, prayerId: "asr", date: "2026-11-30", previous: "pending" });
    });
    expect(mockToast.show).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith(TRACKER);
  });

  it("can't be cancelled while the mark is being written", async () => {
    const pending = deferred<CommandResult>();
    handle.mockReturnValueOnce(pending.promise);
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));

    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve({ ok: true, prayerId: "asr", date: "2026-11-30", previous: "pending" });
    });
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
  });

  it("after the PIN gate deferred the first tap, a second confirm marks exactly once", async () => {
    mockPinLock.deferActionsUntilPinUnlock = true;
    handle.mockResolvedValueOnce("deferred");
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));

    expect(handle).toHaveBeenCalledTimes(2);
    expect(mockToast.show).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
  });

  it("undo without a marked date restores today's status once", async () => {
    const setPrayerStatus = jest.fn(async () => undefined);
    seedTracker({ setPrayerStatus });
    handle.mockResolvedValueOnce({
      ok: true,
      prayerId: "asr",
      previous: "delayed",
    } as CommandResult);
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));
    const options = mockToast.show.mock.calls[0]?.[1] as { action: { onPress: () => void } };
    options.action.onPress();
    options.action.onPress();

    expect(setPrayerStatus).toHaveBeenCalledTimes(1);
    expect(setPrayerStatus).toHaveBeenCalledWith("asr", "delayed");
  });
});

describe("mark-current - outcomes", () => {
  it.each<[string, CommandResult, keyof typeof mockToast, string]>([
    [
      "a Salah marked over a non-pending status",
      { ok: true, prayerId: "asr", date: "2026-11-30", previous: "missed" } as CommandResult,
      "success",
      "Salah marked",
    ],
    [
      "a Salah already completed",
      { ok: true, prayerId: "asr", alreadyCompleted: true } as CommandResult,
      "info",
      "Already marked",
    ],
    [
      "an excused period",
      { ok: false, reason: "excused" } as CommandResult,
      "info",
      "Tracking is paused for this excused period",
    ],
    [
      "every Salah already done",
      { ok: false, reason: "already_done" } as CommandResult,
      "info",
      "All obligatory Salah marked for today",
    ],
    [
      "any other failure",
      { ok: false, reason: "no_location" } as unknown as CommandResult,
      "info",
      "Could not mark Salah",
    ],
  ])("reports %s once and returns to the checklist", async (_label, result, kind, message) => {
    handle.mockResolvedValueOnce(result);
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: CONFIRM }));

    expect(mockToast[kind]).toHaveBeenCalledTimes(1);
    expect(mockToast[kind]).toHaveBeenCalledWith(message);
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith(TRACKER);
  });
});

describe("mark-current - never acts on open", () => {
  it("offers the mark when the excused period was recorded on another day", async () => {
    seedTracker({ date: "2000-01-01", excusedReason: "travel" });
    await openScreen();

    expect(screen.getByRole("button", { name: CONFIRM })).toBeTruthy();
    expect(handle).not.toHaveBeenCalled();
  });

  it("shows only the checking state while the checklist is still loading", async () => {
    const load = deferred<void>();
    trackerStore.setState({ isReady: false, load: () => load.promise } as never);
    await openScreen();

    expect(screen.queryByRole("button", { name: CONFIRM })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(handle).not.toHaveBeenCalled();

    await act(async () => {
      seedTracker();
      load.resolve();
    });
    expect(screen.getByRole("button", { name: CONFIRM })).toBeTruthy();
    expect(handle).not.toHaveBeenCalled();
  });

  it("leaving before the preview is ready marks nothing", async () => {
    const load = deferred<void>();
    trackerStore.setState({ isReady: false, load: () => load.promise } as never);
    const { unmount } = await openScreen();

    await unmount();
    await act(async () => {
      seedTracker();
      load.resolve();
    });

    expect(handle).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockToast.show).not.toHaveBeenCalled();
  });

  it("the open-checklist button on the all-done card marks nothing", async () => {
    resolve.mockReturnValue(null);
    await openScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Open checklist" }));

    expect(handle).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith(TRACKER);
  });
});
