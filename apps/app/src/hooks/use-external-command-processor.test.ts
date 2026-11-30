import { act, renderHook } from "@testing-library/react-native";

import i18n from "@/i18n";
import { handleExternalCommand } from "@/lib/external-commands";
import {
  nativeActivateWatchSession,
  nativeDrainCommands,
  nativeEnqueueCommand,
  subscribeNativeCommands,
} from "@/lib/external-commands/native-bridge";
import type { ExternalCommand } from "@/lib/external-commands/types";
import * as sentry from "@/lib/sentry";
import { captureAppStateListener } from "@/test-support/app-state";
import { deferred } from "@/test-support/async";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { setPlatform } from "@/test-support/platform";

import {
  isRefusedWhileAppLocked,
  shouldHoldExternalCommands,
  useExternalCommandProcessor,
} from "./use-external-command-processor";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/features/pin-lock", () => ({
  usePinLock: () => ({
    deferActionsUntilPinUnlock: mockPinLocked.current,
    isReady: true,
    isPinEnabled: mockAppLockOn.current,
    hasStoredPin: mockAppLockOn.current,
  }),
}));
jest.mock("@/lib/external-commands", () => ({ handleExternalCommand: jest.fn() }));
jest.mock("@/lib/external-commands/native-bridge", () => ({
  isExternalCommandsSupported: jest.fn(() => true),
  nativeActivateWatchSession: jest.fn(async () => undefined),
  nativeDrainCommands: jest.fn(async () => []),
  nativeEnqueueCommand: jest.fn(async () => undefined),
  subscribeNativeCommands: jest.fn(() => mockUnsubscribe),
}));

const mockPinLocked = { current: false };
/** App Lock (enabled + stored PIN). Off by default: every older test is the "App Lock off" path. */
const mockAppLockOn = { current: false };
const mockUnsubscribe = jest.fn();

const handleMock = handleExternalCommand as jest.Mock;
const drainMock = nativeDrainCommands as jest.Mock;

const MARK: ExternalCommand = { type: "mark-current-obligatory", source: "siri" };

let restorePlatform: () => void = () => {};
const appState = captureAppStateListener();

async function setup() {
  const hook = await renderHook(() => useExternalCommandProcessor());
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

/** Mounts with the given native commands waiting in the queue. */
async function drainWith(commands: ExternalCommand[]) {
  drainMock.mockResolvedValueOnce(commands);
  return setup();
}

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  mockPinLocked.current = false;
  mockAppLockOn.current = false;
});

afterEach(() => {
  restorePlatform();
  restorePlatform = () => {};
});

describe("useExternalCommandProcessor", () => {
  it("activates the watch session and drains on mount", async () => {
    const { unmount } = await setup();
    expect(nativeActivateWatchSession).toHaveBeenCalled();
    expect(drainMock).toHaveBeenCalledTimes(1);
    await unmount();
    expect(mockUnsubscribe).toHaveBeenCalled();
    expect(appState.spy.mock.results.at(-1)?.value.remove).toHaveBeenCalled();
  });

  it.each([
    ["web", { OS: "web" as const }],
    ["TV", { isTV: true }],
  ])("does nothing on %s", async (_label, platform) => {
    restorePlatform = setPlatform(platform);
    await setup();
    expect(nativeActivateWatchSession).not.toHaveBeenCalled();
    expect(drainMock).not.toHaveBeenCalled();
  });

  it("opens routes from commands", async () => {
    await drainWith([{ type: "open-route", href: "/qaza" }]);
    expect(mockRouter.push).toHaveBeenCalledWith("/qaza");
    expect(handleMock).not.toHaveBeenCalled();
  });

  it("ignores open-route commands that are not in-app paths", async () => {
    await drainWith([{ type: "open-route", href: "https://evil.example/login" }]);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it.each([
    [{ ok: true }, "success", "externalCommands.marked"],
    [{ ok: true, alreadyCompleted: true }, "success", "externalCommands.alreadyDone"],
    [{ ok: false, reason: "excused" }, "info", "externalCommands.excused"],
    [{ ok: false, reason: "already_done" }, "info", "externalCommands.allDone"],
    [{ ok: false, reason: "locked" }, "info", "externalCommands.locked"],
    [{ ok: false, reason: "not_started" }, "info", "widgets.watch.notYet"],
    [{ ok: false, reason: "no_prayer" }, "info", "externalCommands.failed"],
  ] as const)("toasts the result %j", async (result, kind, key) => {
    handleMock.mockResolvedValueOnce(result);
    await drainWith([MARK]);
    expect(handleMock).toHaveBeenCalledWith(MARK, { defer: false });
    expect(mockToast[kind]).toHaveBeenCalledWith(i18n.t(key));
  });

  it("confirms a mark-current with one toast whose Undo reverts it (P5-07)", async () => {
    const { trackerStore } =
      require("@/stores/tracker-store") as typeof import("@/stores/tracker-store");
    const setPrayerStatus = jest.fn(async () => undefined);
    const original = trackerStore.getState();
    trackerStore.setState({
      isReady: true,
      prayerStatus: { asr: "pending" },
      setPrayerStatus,
    } as never);
    try {
      handleMock.mockResolvedValueOnce({ ok: true, prayerId: "asr" });
      await drainWith([MARK]);

      expect(mockToast.show).toHaveBeenCalledTimes(1);
      expect(mockToast.success).not.toHaveBeenCalled();
      const [title, options] = mockToast.show.mock.calls[0];
      expect(title).toBe("Asr marked as prayed");
      expect(options.action.label).toBe("Undo");
      await act(async () => options.action.onPress());
      expect(setPrayerStatus).toHaveBeenCalledWith("asr", "pending");
    } finally {
      trackerStore.setState(original);
    }
  });

  it("Undo reverts the day the handler marked — last night's Isha after midnight (MOB-Q-1)", async () => {
    const { trackerStore } =
      require("@/stores/tracker-store") as typeof import("@/stores/tracker-store");
    const setPrayerStatus = jest.fn(async () => undefined);
    const setPrayerStatusOnDate = jest.fn(async () => undefined);
    const original = trackerStore.getState();
    // Today's Isha is still ahead; the handler reports yesterday's previous status.
    trackerStore.setState({
      isReady: true,
      prayerStatus: { isha: "completed" },
      setPrayerStatus,
      setPrayerStatusOnDate,
    } as never);
    try {
      handleMock.mockResolvedValueOnce({
        ok: true,
        prayerId: "isha",
        date: "2026-07-02",
        previous: "delayed",
      });
      await drainWith([{ type: "mark-prayer", prayerId: "isha", date: "2026-07-02" }]);

      const [title, options] = mockToast.show.mock.calls[0];
      expect(title).toBe("Isha marked as prayed");
      await act(async () => options.action.onPress());
      expect(setPrayerStatusOnDate).toHaveBeenCalledWith("2026-07-02", "isha", "delayed");
      expect(setPrayerStatus).not.toHaveBeenCalled();
    } finally {
      trackerStore.setState(original);
    }
  });

  describe("Undo edge cases", () => {
    const { trackerStore } =
      require("@/stores/tracker-store") as typeof import("@/stores/tracker-store");
    let original: ReturnType<typeof trackerStore.getState>;
    beforeEach(() => {
      original = trackerStore.getState();
    });
    afterEach(() => trackerStore.setState(original));

    it("treats a Salah with no logged status as pending and undoes only once", async () => {
      const setPrayerStatus = jest.fn(async () => undefined);
      trackerStore.setState({ isReady: true, prayerStatus: {}, setPrayerStatus } as never);
      handleMock.mockResolvedValueOnce({ ok: true, prayerId: "maghrib" });
      await drainWith([MARK]);

      const [title, options] = mockToast.show.mock.calls[0];
      expect(title).toBe("Maghrib marked as prayed");
      await act(async () => options.action.onPress());
      await act(async () => options.action.onPress());
      expect(setPrayerStatus).toHaveBeenCalledTimes(1);
      expect(setPrayerStatus).toHaveBeenCalledWith("maghrib", "pending");
    });

    it("skips Undo when the tracker never loaded (PIN lock) and the handler gave no previous", async () => {
      mockPinLocked.current = true;
      const load = jest.fn(async () => undefined);
      trackerStore.setState({ isReady: false, prayerStatus: {}, load } as never);
      handleMock.mockResolvedValueOnce({ ok: true, prayerId: "asr" });
      await drainWith([MARK]);

      expect(load).not.toHaveBeenCalled();
      expect(mockToast.show).not.toHaveBeenCalled();
      expect(mockToast.success).toHaveBeenCalledWith(i18n.t("externalCommands.marked"));
    });
  });

  describe("Undo after a cold start (B-21)", () => {
    const { trackerStore } =
      require("@/stores/tracker-store") as typeof import("@/stores/tracker-store");
    let original: ReturnType<typeof trackerStore.getState>;
    beforeEach(() => {
      original = trackerStore.getState();
    });
    afterEach(() => trackerStore.setState(original));

    /** A tracker that is not loaded yet and loads `prayerStatus` on demand. */
    const coldTracker = (prayerStatus: Record<string, string>) => {
      const setPrayerStatus = jest.fn(async () => undefined);
      const load = jest.fn(async () => {
        trackerStore.setState({ isReady: true, prayerStatus } as never);
      });
      trackerStore.setState({ isReady: false, prayerStatus: {}, load, setPrayerStatus } as never);
      return { load, setPrayerStatus };
    };

    it.each(["pending", "delayed"])(
      "loads the tracker first so a %s Salah still gets Undo",
      async (previous) => {
        const { load, setPrayerStatus } = coldTracker({ asr: previous });
        handleMock.mockResolvedValueOnce({ ok: true, prayerId: "asr" });
        await drainWith([MARK]);

        expect(load).toHaveBeenCalledTimes(1);
        expect(load.mock.invocationCallOrder[0]).toBeLessThan(
          handleMock.mock.invocationCallOrder[0],
        );
        const [, options] = mockToast.show.mock.calls[0];
        await act(async () => options.action.onPress());
        expect(setPrayerStatus).toHaveBeenCalledWith("asr", previous);
      },
    );

    it("keeps the plain confirmation when the Salah was Missed", async () => {
      coldTracker({ asr: "missed" });
      handleMock.mockResolvedValueOnce({ ok: true, prayerId: "asr" });
      await drainWith([MARK]);

      expect(mockToast.show).not.toHaveBeenCalled();
      expect(mockToast.success).toHaveBeenCalledWith(i18n.t("externalCommands.marked"));
    });

    it("does not load while the PIN lock defers the command", async () => {
      mockPinLocked.current = true;
      const { load } = coldTracker({ asr: "pending" });
      handleMock.mockResolvedValueOnce("deferred");
      await drainWith([MARK]);

      expect(load).not.toHaveBeenCalled();
    });
  });

  it("drains again when native commands arrive or the app returns", async () => {
    await setup();
    const onCommands = (subscribeNativeCommands as jest.Mock).mock.calls[0][0] as () => void;
    await act(async () => {
      onCommands();
    });
    await act(async () => {
      appState.emit("background");
    });
    expect(drainMock).toHaveBeenCalledTimes(2);
    await act(async () => {
      appState.emit("active");
    });
    expect(drainMock).toHaveBeenCalledTimes(3);
  });

  it("skips a drain while one is already running", async () => {
    const drain = deferred<ExternalCommand[]>();
    drainMock.mockReturnValueOnce(drain.promise);
    await setup();
    await act(async () => {
      appState.emit("active");
    });
    expect(drainMock).toHaveBeenCalledTimes(1);
    await act(async () => drain.resolve([]));
  });

  it("queues deferred commands and replays them once the pin unlocks", async () => {
    mockPinLocked.current = true;
    handleMock.mockResolvedValueOnce("deferred");
    const hook = await drainWith([MARK]);
    expect(handleMock).toHaveBeenCalledWith(MARK, { defer: true });
    expect(mockToast.success).not.toHaveBeenCalled();

    mockPinLocked.current = false;
    handleMock.mockResolvedValueOnce({ ok: true });
    await hook.rerender({});
    await act(async () => {
      await Promise.resolve();
    });
    expect(handleMock).toHaveBeenLastCalledWith(MARK, { defer: false });
    expect(mockToast.success).toHaveBeenCalled();
  });

  describe("App Lock backstop (MOB-SEC-15)", () => {
    const WATCH_MARK: ExternalCommand = {
      type: "mark-prayer",
      prayerId: "asr",
      date: "2026-07-03",
      source: "watch",
      enqueuedAt: 1,
    };

    it("leaves the native queue untouched while the PIN gate is up, then applies after unlock", async () => {
      mockAppLockOn.current = true;
      mockPinLocked.current = true;
      const hook = await setup();
      const onCommands = (subscribeNativeCommands as jest.Mock).mock.calls[0][0] as () => void;
      await act(async () => {
        onCommands();
        appState.emit("active");
      });
      expect(drainMock).not.toHaveBeenCalled();
      expect(handleMock).not.toHaveBeenCalled();

      // PIN entered: the held mark (still in the native queue) is applied.
      mockPinLocked.current = false;
      drainMock.mockResolvedValueOnce([MARK]);
      handleMock.mockResolvedValueOnce({ ok: true });
      await hook.rerender({});
      await act(async () => {
        await Promise.resolve();
      });
      expect(drainMock).toHaveBeenCalledTimes(1);
      expect(handleMock).toHaveBeenCalledWith(MARK, { defer: false });
    });

    it("holds while the app is in the background (the PIN re-locks on foreground)", async () => {
      mockAppLockOn.current = true;
      await setup();
      expect(drainMock).toHaveBeenCalledTimes(1); // unlocked + foreground: drains on mount
      const onCommands = (subscribeNativeCommands as jest.Mock).mock.calls[0][0] as () => void;
      await act(async () => {
        appState.emit("background");
      });
      await act(async () => {
        onCommands();
      });
      expect(drainMock).toHaveBeenCalledTimes(1);
      await act(async () => {
        appState.emit("active");
      });
      expect(drainMock).toHaveBeenCalledTimes(2);
    });

    it("does not drain on foreground when the PIN lock engages in the same event", async () => {
      mockAppLockOn.current = true;
      const hook = await setup();
      await act(async () => {
        appState.emit("background");
      });
      // The provider locks on 'active'; the re-render carries both changes at once.
      mockPinLocked.current = true;
      await act(async () => {
        appState.emit("active");
        await hook.rerender({});
      });
      expect(drainMock).toHaveBeenCalledTimes(1);
    });

    it("puts a command deferred by the handler back in the native queue (survives a kill)", async () => {
      mockAppLockOn.current = true;
      handleMock.mockResolvedValueOnce("deferred");
      await drainWith([MARK]);
      expect(nativeEnqueueCommand).toHaveBeenCalledWith(MARK);
    });

    it("keeps App Lock off exactly as before: a deferred command waits in memory", async () => {
      mockPinLocked.current = true;
      handleMock.mockResolvedValueOnce("deferred");
      await drainWith([MARK]);
      expect(nativeEnqueueCommand).not.toHaveBeenCalled();
    });

    it.each(["watch", "wear"] as const)(
      "refuses a %s mark while App Lock is on, applies it when off",
      async (source) => {
        const command = { ...WATCH_MARK, source };
        mockAppLockOn.current = true;
        await drainWith([command]);
        expect(handleMock).not.toHaveBeenCalled();

        mockAppLockOn.current = false;
        handleMock.mockResolvedValueOnce({ ok: true });
        await drainWith([command]);
        expect(handleMock).toHaveBeenCalledWith(command, { defer: false });
      },
    );

    it("still applies phone-side marks after unlock with App Lock on", async () => {
      mockAppLockOn.current = true;
      handleMock.mockResolvedValueOnce({ ok: true });
      await drainWith([{ ...MARK, source: "widget" }]);
      expect(handleMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("hold rules", () => {
    it.each([
      [{ pinReady: true, appLockOn: false, pinGateUp: true, foreground: false }, false],
      [{ pinReady: true, appLockOn: true, pinGateUp: false, foreground: true }, false],
      [{ pinReady: true, appLockOn: true, pinGateUp: true, foreground: true }, true],
      [{ pinReady: true, appLockOn: true, pinGateUp: false, foreground: false }, true],
      [{ pinReady: false, appLockOn: false, pinGateUp: true, foreground: true }, true],
    ])("shouldHoldExternalCommands(%j) → %p", (input, expected) => {
      expect(shouldHoldExternalCommands(input)).toBe(expected);
    });

    it("refuses only watch / wear marks", () => {
      expect(isRefusedWhileAppLocked({ ...MARK, source: "watch" })).toBe(true);
      expect(isRefusedWhileAppLocked({ ...MARK, source: "siri" })).toBe(false);
      expect(isRefusedWhileAppLocked({ type: "open-route", href: "/", source: "wear" })).toBe(
        false,
      );
    });
  });

  describe("failures", () => {
    const captureSpy = jest.spyOn(sentry, "captureAppException").mockImplementation(() => {});
    const unhandled = jest.fn();
    beforeAll(() => process.on("unhandledRejection", unhandled));
    afterAll(() => {
      process.off("unhandledRejection", unhandled);
      captureSpy.mockRestore();
    });
    beforeEach(() => unhandled.mockClear());

    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    it("keeps processing the batch when one command throws", async () => {
      handleMock.mockRejectedValueOnce(new Error("store offline"));
      await drainWith([MARK, { type: "open-route", href: "/qaza" }]);
      await settle();
      expect(mockRouter.push).toHaveBeenCalledWith("/qaza");
      expect(mockToast.info).toHaveBeenCalledWith(i18n.t("externalCommands.failed"));
      expect(captureSpy).toHaveBeenCalledWith(expect.any(Error), {
        tags: { external_command: MARK.type },
      });
      expect(unhandled).not.toHaveBeenCalled();
    });

    it("reports an unreadable native queue instead of rejecting", async () => {
      drainMock.mockRejectedValueOnce(new Error("bridge gone"));
      await setup();
      await settle();
      expect(captureSpy).toHaveBeenCalledWith(expect.any(Error), {
        tags: { external_command: "drain" },
      });
      expect(unhandled).not.toHaveBeenCalled();
    });
  });
});

describe("useExternalCommandProcessor blank result copy", () => {
  it("skips the toast when the result's translation is blank", async () => {
    const t = jest.spyOn(i18n, "t").mockReturnValue("" as never);
    try {
      handleMock.mockResolvedValueOnce({ ok: false, reason: "no_prayer" });
      await drainWith([MARK]);
      expect(handleMock).toHaveBeenCalledWith(MARK, { defer: false });
      expect(mockToast.info).not.toHaveBeenCalled();
      expect(mockToast.success).not.toHaveBeenCalled();
    } finally {
      t.mockRestore();
    }
  });
});
