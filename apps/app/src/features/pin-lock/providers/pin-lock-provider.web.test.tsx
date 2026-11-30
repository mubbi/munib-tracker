import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { LOCKOUT_ATTEMPTS_THRESHOLD } from "@/features/pin-lock/lib/pin-lockout";
import {
  PIN_LOCK_CHANNEL,
  readWebPinRecord,
  resetPinLockChannelForTests,
  updateWebPinRecord,
} from "@/features/pin-lock/lib/web-pin-record";
import {
  type PinLockContextValue,
  PinLockProvider,
  usePinLock,
} from "@/features/pin-lock/providers/pin-lock-provider";
import { captureAppStateListener } from "@/test-support/app-state";
import { mockDeviceKey, resetDeviceKeyMock } from "@/test-support/mocks/device-key";
import { mockSecureStore, resetSafeSecureStoreMock } from "@/test-support/mocks/safe-secure-store";
import { usePlatformSwitch } from "@/test-support/platform";

jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
jest.mock(
  "@/lib/notifications/platform",
  () => require("@/test-support/mocks/notifications-platform").notificationsPlatformMock,
);
jest.mock(
  "@/lib/storage/device-key",
  () => require("@/test-support/mocks/device-key").deviceKeyMock,
);
jest.mock("@/features/pin-lock/lib/pin-crypto", () => ({
  ...jest.requireActual("@/features/pin-lock/lib/pin-crypto"),
  hashPin: async (pin: string) => `HASH:${pin}`,
  verifyPinHash: async (pin: string, stored: string) => stored === `HASH:${pin}`,
}));
const mockWipe = jest.fn(async () => undefined);
jest.mock("@/lib/wipe-local-data", () => ({ wipeLocalDeviceData: () => mockWipe() }));

const PIN = "123456";
const WRONG = "000000";

/** In-memory `BroadcastChannel`: each instance is one tab. */
class FakeChannel {
  static all = new Set<FakeChannel>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    FakeChannel.all.add(this);
  }
  postMessage(data: unknown) {
    for (const other of FakeChannel.all) {
      if (other !== this && other.name === this.name) other.onmessage?.({ data });
    }
  }
  close() {
    FakeChannel.all.delete(this);
  }
}

const g = globalThis as Record<string, unknown>;
const wrapper = ({ children }: { children: ReactNode }) => (
  <PinLockProvider>{children}</PinLockProvider>
);

/** Mounts the provider (a page load) and waits for the record to load. */
async function load() {
  const appState = captureAppStateListener();
  const hook = await renderHook(() => usePinLock(), { wrapper });
  await waitFor(() => expect(hook.result.current.isReady).toBe(true));
  const ctx = () => hook.result.current;
  const run = async <T,>(action: (value: PinLockContextValue) => T): Promise<Awaited<T>> => {
    let out!: Awaited<T>;
    await act(async () => {
      out = await action(hook.result.current);
    });
    return out;
  };
  const emit = async (state: string) => {
    await act(async () => {
      appState.emit(state);
    });
  };
  return { ...hook, ctx, run, emit };
}

/** App Lock already on with `PIN` (as left by an earlier visit). */
async function seedEnabled(extra: Record<string, unknown> = {}) {
  await updateWebPinRecord((r) => ({ ...r, hash: `HASH:${PIN}`, enabled: true, ...extra }));
}

describe("App Lock on web", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(async () => {
    onPlatform({ OS: "web" });
    jest.useRealTimers();
    resetDeviceKeyMock();
    resetSafeSecureStoreMock();
    mockWipe.mockClear();
    await AsyncStorage.clear();
    FakeChannel.all.clear();
    g.BroadcastChannel = FakeChannel;
    resetPinLockChannelForTests();
  });

  afterEach(() => {
    delete g.BroadcastChannel;
    resetPinLockChannelForTests();
  });

  it("is available on web, without biometrics, and never uses SecureStore", async () => {
    const { ctx, run } = await load();
    expect(ctx().isSupported).toBe(true);
    expect(ctx().webSessionOnly).toBe(false);

    await expect(run((c) => c.enablePin(PIN))).resolves.toBe(true);

    expect(ctx().isPinEnabled).toBe(true);
    expect(ctx().biometricsSupported).toBe(false);
    expect(mockSecureStore.size).toBe(0);
    expect(await readWebPinRecord()).toEqual(
      expect.objectContaining({ enabled: true, hash: `HASH:${PIN}` }),
    );
  });

  it("is not offered in a private window (page-session key)", async () => {
    mockDeviceKey.state = "session";
    const { ctx } = await load();
    expect(ctx().webSessionOnly).toBe(true);
    expect(ctx().isSupported).toBe(false);
  });

  it("is not offered on TV", async () => {
    onPlatform({ OS: "android", isTV: true });
    const { ctx } = await load();
    expect(ctx().isSupported).toBe(false);
  });

  it("locks on every page load", async () => {
    await seedEnabled();
    const { ctx, run } = await load();
    expect(ctx().isLocked).toBe(true);
    await expect(run((c) => c.unlock(PIN))).resolves.toBe(true);
    expect(ctx().isLocked).toBe(false);
  });

  describe("returning to the tab", () => {
    beforeEach(() => jest.useFakeTimers({ now: Date.parse("2026-11-30T10:00:00Z") }));
    afterEach(() => jest.useRealTimers());

    async function unlockedWithTimeout(lockTimeoutMs: number) {
      await seedEnabled({ lockTimeoutMs });
      const page = await load();
      await page.run((c) => c.unlock(PIN));
      return page;
    }

    it("relocks when the tab was hidden longer than the relock delay", async () => {
      const { ctx, emit } = await unlockedWithTimeout(60_000);
      await emit("background");
      jest.setSystemTime(Date.now() + 61_000);
      await emit("active");
      expect(ctx().isLocked).toBe(true);
    });

    it("stays unlocked within the relock delay", async () => {
      const { ctx, emit } = await unlockedWithTimeout(60_000);
      await emit("background");
      jest.setSystemTime(Date.now() + 30_000);
      await emit("active");
      expect(ctx().isLocked).toBe(false);
    });

    it("relocks straight away with 'Immediately'", async () => {
      const { ctx, emit } = await unlockedWithTimeout(0);
      await emit("background");
      await emit("active");
      expect(ctx().isLocked).toBe(true);
    });
  });

  it("keeps the lockout after a reload", async () => {
    await seedEnabled();
    const first = await load();
    for (let i = 0; i < LOCKOUT_ATTEMPTS_THRESHOLD; i += 1) {
      await first.run((c) => c.unlock(WRONG));
    }
    expect(first.ctx().isLockedOut).toBe(true);
    await first.unmount();

    const reloaded = await load();
    expect(reloaded.ctx().isLocked).toBe(true);
    expect(reloaded.ctx().isLockedOut).toBe(true);
    await expect(reloaded.run((c) => c.unlock(PIN))).resolves.toBe(false);
    expect((await readWebPinRecord()).failedAttempts).toBe(LOCKOUT_ATTEMPTS_THRESHOLD);
  });

  describe("with another tab open", () => {
    it("unlocks when the other tab is unlocked", async () => {
      await seedEnabled();
      const { ctx } = await load();
      expect(ctx().isLocked).toBe(true);

      await act(async () => {
        new FakeChannel(PIN_LOCK_CHANNEL).postMessage({ type: "unlocked" });
      });
      expect(ctx().isLocked).toBe(false);
    });

    it("locks when the other tab locks", async () => {
      await seedEnabled();
      const { ctx, run } = await load();
      await run((c) => c.unlock(PIN));

      await act(async () => {
        new FakeChannel(PIN_LOCK_CHANNEL).postMessage({ type: "locked" });
      });
      await waitFor(() => expect(ctx().isLocked).toBe(true));
    });

    it("tells the other tab when it unlocks", async () => {
      await seedEnabled();
      const { run } = await load();
      const otherTab = new FakeChannel(PIN_LOCK_CHANNEL);
      const heard = jest.fn();
      otherTab.onmessage = (event) => heard(event.data);

      await run((c) => c.unlock(PIN));
      expect(heard).toHaveBeenCalledWith({ type: "unlocked" });
    });

    it("picks up App Lock turned off in the other tab", async () => {
      await seedEnabled();
      const { ctx } = await load();
      await act(async () => {
        await AsyncStorage.clear();
        new FakeChannel(PIN_LOCK_CHANNEL).postMessage({ type: "record" });
      });
      await waitFor(() => expect(ctx().isPinEnabled).toBe(false));
      expect(ctx().isLocked).toBe(false);
    });
  });

  describe("when the PIN record can't be opened", () => {
    it("fails closed: stays locked and asks for a reset (never unlocks by itself)", async () => {
      await seedEnabled();
      mockDeviceKey.decryptResult = "null";
      const { ctx } = await load();
      expect(ctx().isLocked).toBe(true);
      expect(ctx().isPinEnabled).toBe(true);
      expect(ctx().pinRecordProblem).toBe("unreadable");
    });

    it("resetting erases this browser's data and turns App Lock off", async () => {
      await seedEnabled();
      mockDeviceKey.decryptResult = "null";
      const { ctx, run } = await load();

      await expect(run((c) => c.resetUnreadableAppLock())).resolves.toBe(true);

      expect(mockWipe).toHaveBeenCalled();
      expect(ctx().isLocked).toBe(false);
      expect(ctx().isPinEnabled).toBe(false);
      expect(ctx().pinRecordProblem).toBeNull();
      expect(await AsyncStorage.getItem("munib.pinLock.record.v1")).toBeNull();
    });

    it("can't decide right now: stays locked, keeps the record, and retries", async () => {
      await seedEnabled();
      mockDeviceKey.decryptResult = "throw";
      const { ctx, run } = await load();
      expect(ctx().pinRecordProblem).toBe("unavailable");
      expect(ctx().isLocked).toBe(true);

      mockDeviceKey.decryptResult = "ok";
      await run((c) => c.retryPinRecord());
      expect(ctx().pinRecordProblem).toBeNull();
      expect(ctx().isLocked).toBe(true);
      await expect(run((c) => c.unlock(PIN))).resolves.toBe(true);
    });
  });

  it("removes the record when App Lock is turned off", async () => {
    await seedEnabled();
    const { run } = await load();
    await expect(run((c) => c.disablePin(PIN))).resolves.toBe(true);
    expect(await AsyncStorage.getItem("munib.pinLock.record.v1")).toBeNull();
  });
});
