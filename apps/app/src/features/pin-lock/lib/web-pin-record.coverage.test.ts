import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  clearWebPinRecord,
  EMPTY_WEB_PIN_RECORD,
  isWebPinRecordSessionOnly,
  PIN_RECORD_CONTEXT,
  postPinLockMessage,
  readWebPinRecord,
  readWebPinRecordState,
  resetPinLockChannelForTests,
  subscribePinLockMessages,
  updateWebPinRecord,
  WEB_PIN_RECORD_KEY,
} from "@/features/pin-lock/lib/web-pin-record";
import { mockDeviceKey, resetDeviceKeyMock } from "@/test-support/mocks/device-key";
import { usePlatform } from "@/test-support/platform";

jest.mock(
  "@/lib/storage/device-key",
  () => require("@/test-support/mocks/device-key").deviceKeyMock,
);

const g = globalThis as Record<string, unknown>;

/** Stores `plaintext` sealed the way the device-key mock opens it. */
async function storeSealed(plaintext: string): Promise<void> {
  const envelope = await mockDeviceKey.encryptLocal(PIN_RECORD_CONTEXT, plaintext);
  await AsyncStorage.setItem(WEB_PIN_RECORD_KEY, JSON.stringify(envelope));
}

/** Overrides `globalThis.navigator` for one test; returns the restore. */
function withNavigator(value: unknown): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value });
  return () => {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else delete g.navigator;
  };
}

beforeEach(async () => {
  resetDeviceKeyMock();
  await AsyncStorage.clear();
  resetPinLockChannelForTests();
});

afterEach(() => {
  delete g.BroadcastChannel;
  resetPinLockChannelForTests();
});

describe("web PIN record — native", () => {
  usePlatform({ OS: "ios" });

  it("is never session-only, reads empty, refuses updates and ignores clears", async () => {
    await AsyncStorage.setItem(WEB_PIN_RECORD_KEY, "anything");

    await expect(isWebPinRecordSessionOnly()).resolves.toBe(false);
    await expect(readWebPinRecordState()).resolves.toEqual({
      kind: "ok",
      record: EMPTY_WEB_PIN_RECORD,
      stored: false,
    });
    await expect(updateWebPinRecord((r) => r)).rejects.toThrow("Web PIN record unavailable");
    await clearWebPinRecord();
    expect(await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)).toBe("anything");
  });
});

describe("web PIN record — web edge cases", () => {
  usePlatform({ OS: "web" });

  it("reads WebCrypto missing as unavailable", async () => {
    const previousCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: {} });
    try {
      await expect(isWebPinRecordSessionOnly()).resolves.toBe(false);
      await expect(readWebPinRecordState()).resolves.toEqual(
        expect.objectContaining({ kind: "ok", stored: false }),
      );
    } finally {
      if (previousCrypto) Object.defineProperty(globalThis, "crypto", previousCrypto);
      else delete g.crypto;
    }
  });

  it("treats a failing key-state lookup as not session-only", async () => {
    const original = Object.getOwnPropertyDescriptor(mockDeviceKey, "state");
    Object.defineProperty(mockDeviceKey, "state", {
      configurable: true,
      get: () => {
        throw new Error("key store busy");
      },
    });
    try {
      await expect(isWebPinRecordSessionOnly()).resolves.toBe(false);
    } finally {
      if (original) Object.defineProperty(mockDeviceKey, "state", original);
    }
  });

  it("reports a stored value that isn't JSON as unreadable, and reads it as an empty record", async () => {
    await AsyncStorage.setItem(WEB_PIN_RECORD_KEY, "{not json");
    await expect(readWebPinRecordState()).resolves.toEqual({ kind: "unreadable" });
    await expect(readWebPinRecord()).resolves.toEqual(EMPTY_WEB_PIN_RECORD);
  });

  it.each([
    ["not JSON", "PIN4:not-json"],
    ["null", "null"],
    ["a number", "42"],
  ])("opens a sealed plaintext that is %s as an empty record", async (_what, plaintext) => {
    await storeSealed(plaintext);
    await expect(readWebPinRecordState()).resolves.toEqual({
      kind: "ok",
      record: EMPTY_WEB_PIN_RECORD,
      stored: true,
    });
  });

  it("sanitises a sealed record's fields", async () => {
    await storeSealed(
      JSON.stringify({
        hash: "",
        enabled: "yes",
        failedAttempts: "3",
        lockoutUntil: Number.POSITIVE_INFINITY,
        lockTimeoutMs: 60_000,
      }),
    );
    await expect(readWebPinRecord()).resolves.toEqual({
      hash: null,
      enabled: false,
      failedAttempts: 0,
      lockoutUntil: null,
      lockTimeoutMs: 60_000,
    });

    await storeSealed(JSON.stringify({ hash: "PIN4:h", enabled: true, failedAttempts: -2.7 }));
    await expect(readWebPinRecord()).resolves.toEqual({
      hash: "PIN4:h",
      enabled: true,
      failedAttempts: 0,
      lockoutUntil: null,
      lockTimeoutMs: null,
    });

    await storeSealed(JSON.stringify({ failedAttempts: 4.9 }));
    expect((await readWebPinRecord()).failedAttempts).toBe(4);
  });

  it("runs updates unguarded when navigator.locks has no request()", async () => {
    const restore = withNavigator({ ...(globalThis.navigator ?? {}), locks: {} });
    try {
      const written = await updateWebPinRecord((r) => ({ ...r, enabled: true }));
      expect(written.enabled).toBe(true);
      await clearWebPinRecord();
      expect(await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)).toBeNull();
    } finally {
      restore();
    }
  });

  it("runs updates unguarded without a navigator", async () => {
    const restore = withNavigator(undefined);
    try {
      await expect(updateWebPinRecord((r) => ({ ...r, failedAttempts: 1 }))).resolves.toEqual(
        expect.objectContaining({ failedAttempts: 1 }),
      );
    } finally {
      restore();
    }
  });
});

describe("cross-tab messages without a usable BroadcastChannel", () => {
  it("is a no-op when the browser has no BroadcastChannel", () => {
    delete g.BroadcastChannel;
    const listener = jest.fn();
    const unsubscribe = subscribePinLockMessages(listener);
    expect(() => postPinLockMessage({ type: "locked" })).not.toThrow();
    expect(() => unsubscribe()).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });

  it("is a no-op when creating the channel throws", () => {
    const Ctor = jest.fn(() => {
      throw new Error("SecurityError");
    });
    g.BroadcastChannel = Ctor;
    expect(() => postPinLockMessage({ type: "unlocked" })).not.toThrow();
    // Cached: the constructor isn't retried.
    subscribePinLockMessages(jest.fn())();
    expect(Ctor).toHaveBeenCalledTimes(1);
  });

  it("ignores non-object messages and stops delivering after unsubscribe", () => {
    let instance: { onmessage: ((event: { data: unknown }) => void) | null } | undefined;
    g.BroadcastChannel = class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      constructor() {
        instance = this;
      }
      postMessage() {}
      close() {}
    };
    const listener = jest.fn();
    const unsubscribe = subscribePinLockMessages(listener);
    const deliver = (data: unknown) => instance?.onmessage?.({ data });

    deliver(null);
    deliver("locked");
    deliver({ type: "record" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ type: "record" });

    unsubscribe();
    deliver({ type: "locked" });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
