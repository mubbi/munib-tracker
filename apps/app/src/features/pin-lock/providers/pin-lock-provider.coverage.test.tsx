import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import {
  PIN_LOCK_CHANNEL,
  readWebPinRecord,
  resetPinLockChannelForTests,
  updateWebPinRecord,
  WEB_PIN_RECORD_KEY,
} from "@/features/pin-lock/lib/web-pin-record";
import {
  type PinLockContextValue,
  PinLockProvider,
  usePinLock,
} from "@/features/pin-lock/providers/pin-lock-provider";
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

/**
 * Switches for the provider's defensive paths: what the provider sees from
 * `isWebPinRecordAvailable()` (the record module itself keeps the real check)
 * and `attemptsRemainingBeforeLockout()`. `null` = the real implementation.
 */
const mockOverrides = {
  webRecordAvailable: null as boolean | null,
  attemptsRemaining: null as number | null,
};
jest.mock("@/features/pin-lock/lib/web-pin-record", () => {
  const actual = jest.requireActual("@/features/pin-lock/lib/web-pin-record");
  return {
    ...actual,
    isWebPinRecordAvailable: () =>
      mockOverrides.webRecordAvailable ?? actual.isWebPinRecordAvailable(),
  };
});
jest.mock("@/features/pin-lock/lib/pin-lockout", () => {
  const actual = jest.requireActual("@/features/pin-lock/lib/pin-lockout");
  return {
    ...actual,
    attemptsRemainingBeforeLockout: (n: number) =>
      mockOverrides.attemptsRemaining ?? actual.attemptsRemainingBeforeLockout(n),
  };
});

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

async function load() {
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
  return { ...hook, ctx, run };
}

async function seedEnabled(extra: Record<string, unknown> = {}) {
  await updateWebPinRecord((r) => ({ ...r, hash: `HASH:${PIN}`, enabled: true, ...extra }));
}

/** Posts `message` from another tab and lets the provider's re-read settle. */
async function fromOtherTab(message: unknown) {
  await act(async () => {
    new FakeChannel(PIN_LOCK_CHANNEL).postMessage(message);
  });
  await act(async () => {
    await readWebPinRecord().catch(() => undefined);
  });
}

describe("PinLockProvider — remaining paths", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(async () => {
    jest.useRealTimers();
    resetDeviceKeyMock();
    resetSafeSecureStoreMock();
    mockWipe.mockReset();
    mockWipe.mockImplementation(async () => undefined);
    mockOverrides.webRecordAvailable = null;
    mockOverrides.attemptsRemaining = null;
    await AsyncStorage.clear();
    FakeChannel.all.clear();
    g.BroadcastChannel = FakeChannel;
    resetPinLockChannelForTests();
  });

  afterEach(() => {
    delete g.BroadcastChannel;
    resetPinLockChannelForTests();
  });

  describe("on web", () => {
    beforeEach(() => onPlatform({ OS: "web" }));

    it("tells the other tabs when this tab locks", async () => {
      await seedEnabled();
      const { ctx, run } = await load();
      await run((c) => c.unlock(PIN));
      const heard = jest.fn();
      new FakeChannel(PIN_LOCK_CHANNEL).onmessage = (event) => heard(event.data);

      await run((c) => c.lock());

      expect(ctx().isLocked).toBe(true);
      expect(heard).toHaveBeenCalledWith({ type: "locked" });
    });

    it("keeps an unlocked tab unlocked when another tab only changed the record", async () => {
      await seedEnabled();
      const { ctx, run } = await load();
      await run((c) => c.unlock(PIN));

      await fromOtherTab({ type: "record" });

      expect(ctx().isPinEnabled).toBe(true);
      expect(ctx().isLocked).toBe(false);
    });

    it("ignores another tab locking while App Lock is off here", async () => {
      const { ctx } = await load();
      expect(ctx().isLocked).toBe(false);

      await fromOtherTab({ type: "locked" });
      expect(ctx().isLocked).toBe(false);

      // Enabled, but no PIN stored yet (setup unfinished): still nothing to unlock with.
      await updateWebPinRecord((r) => ({ ...r, enabled: true, hash: null }));
      await fromOtherTab({ type: "locked" });
      expect(ctx().isLocked).toBe(false);
    });

    it("locks when another tab locks and this tab can't read the record", async () => {
      await seedEnabled();
      const { ctx, run } = await load();
      await run((c) => c.unlock(PIN));

      mockDeviceKey.decryptResult = "null";
      await fromOtherTab({ type: "locked" });
      await waitFor(() => expect(ctx().isLocked).toBe(true));
    });

    it("reports a failed reset of an unreadable record and stays locked", async () => {
      await seedEnabled();
      mockDeviceKey.decryptResult = "null";
      mockWipe.mockRejectedValueOnce(new Error("quota"));
      const { ctx, run } = await load();

      await expect(run((c) => c.resetUnreadableAppLock())).resolves.toBe(false);

      expect(ctx().pinRecordProblem).toBe("unreadable");
      expect(ctx().isLocked).toBe(true);
      expect(await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)).not.toBeNull();
    });

    it("falls back to a plain wrong-PIN error when no attempts are left to count", async () => {
      await seedEnabled();
      mockOverrides.attemptsRemaining = 0;
      const { ctx, run } = await load();

      await expect(run((c) => c.unlock(WRONG))).resolves.toBe(false);

      expect(ctx().unlockError).toBe("pinLock.wrongPin");
      expect(ctx().unlockErrorParams).toBeNull();
    });

    describe("without the encrypted record store (no WebCrypto)", () => {
      beforeEach(() => {
        mockOverrides.webRecordAvailable = false;
      });

      it("starts ready and unlocked, and isn't offered", async () => {
        await seedEnabled();
        const { ctx, run } = await load();
        expect(ctx().isLocked).toBe(false);
        expect(ctx().isPinEnabled).toBe(false);
        expect(ctx().isSupported).toBe(false);
        await expect(run((c) => c.enablePin(PIN))).resolves.toBe(false);
      });

      it("can't store a PIN or a relock delay", async () => {
        const { ctx, run } = await load();

        await expect(run((c) => c.setPin("", PIN))).resolves.toBe(false);
        expect(ctx().hasStoredPin).toBe(false);

        await run((c) => c.setLockTimeoutMs(60_000));
        expect(ctx().lockTimeoutMs).toBe(60_000);
        expect(await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)).toBeNull();
      });

      it("turning App Lock off without a PIN succeeds without touching storage", async () => {
        const { ctx, run } = await load();
        await expect(run((c) => c.disablePin(PIN))).resolves.toBe(true);
        expect(ctx().isPinEnabled).toBe(false);
        expect(await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)).toBeNull();
        expect(mockSecureStore.size).toBe(0);
      });

      it("doesn't count a wrong PIN it can't write back", async () => {
        await seedEnabled({ failedAttempts: 2 });
        const { ctx, run } = await load();

        await expect(run((c) => c.unlock(WRONG))).resolves.toBe(false);

        expect(ctx().unlockError).toBe("pinLock.wrongPinAttemptsRemaining");
        expect(ctx().unlockErrorParams).toEqual({ count: 5 });
        expect((await readWebPinRecord()).failedAttempts).toBe(2);
      });

      it("unlocks with the right PIN without writing the record", async () => {
        await seedEnabled({ failedAttempts: 2 });
        const { ctx, run } = await load();
        await run((c) => c.lock());

        await expect(run((c) => c.unlock(PIN))).resolves.toBe(true);

        expect(ctx().isLocked).toBe(false);
        expect((await readWebPinRecord()).failedAttempts).toBe(2);
      });
    });
  });

  describe("on TV (no App Lock storage)", () => {
    beforeEach(() => onPlatform({ OS: "android", isTV: true }));

    it("locks without telling other tabs, and has no web record to retry", async () => {
      const heard = jest.fn();
      new FakeChannel(PIN_LOCK_CHANNEL).onmessage = (event) => heard(event.data);
      const { ctx, run } = await load();

      await run((c) => c.lock());
      expect(ctx().isLocked).toBe(true);
      expect(heard).not.toHaveBeenCalled();

      await run((c) => c.retryPinRecord());
      expect(ctx().pinRecordProblem).toBeNull();
      expect(ctx().isLocked).toBe(true);
    });
  });
});
