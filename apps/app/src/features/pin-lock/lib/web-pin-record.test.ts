import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  clearWebPinRecord,
  isWebPinRecordAvailable,
  isWebPinRecordSessionOnly,
  PIN_LOCK_CHANNEL,
  PIN_RECORD_CONTEXT,
  postPinLockMessage,
  readWebPinRecord,
  readWebPinRecordState,
  resetPinLockChannelForTests,
  subscribePinLockMessages,
  updateWebPinRecord,
  WEB_PIN_RECORD_KEY,
  WebPinRecordUnreadableError,
} from "@/features/pin-lock/lib/web-pin-record";
import { mockDeviceKey, resetDeviceKeyMock } from "@/test-support/mocks/device-key";
import { setPlatform, usePlatform } from "@/test-support/platform";

jest.mock(
  "@/lib/storage/device-key",
  () => require("@/test-support/mocks/device-key").deviceKeyMock,
);

/** In-memory `BroadcastChannel` across "tabs" (instances) of one test. */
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

beforeEach(async () => {
  resetDeviceKeyMock();
  await AsyncStorage.clear();
  FakeChannel.all.clear();
  g.BroadcastChannel = FakeChannel;
  resetPinLockChannelForTests();
});

afterEach(() => {
  delete g.BroadcastChannel;
  resetPinLockChannelForTests();
});

describe("web PIN record", () => {
  usePlatform({ OS: "web" });

  it("is available on web with WebCrypto, never on native", () => {
    expect(isWebPinRecordAvailable()).toBe(true);
    const restore = setPlatform({ OS: "ios" });
    expect(isWebPinRecordAvailable()).toBe(false);
    restore();
  });

  it("stores only the sealed envelope (no PIN hash in plain storage)", async () => {
    await updateWebPinRecord((r) => ({ ...r, hash: "PIN4:secret-hash", enabled: true }));

    const raw = (await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)) ?? "";
    expect(raw).not.toContain("PIN4");
    expect(raw).not.toContain("secret");
    expect(mockDeviceKey.encryptLocal).toHaveBeenCalledWith(PIN_RECORD_CONTEXT, expect.any(String));
    await expect(readWebPinRecord()).resolves.toEqual({
      hash: "PIN4:secret-hash",
      enabled: true,
      failedAttempts: 0,
      lockoutUntil: null,
      lockTimeoutMs: null,
    });
  });

  it("reads nothing stored as an empty, readable record", async () => {
    await expect(readWebPinRecordState()).resolves.toEqual(
      expect.objectContaining({ kind: "ok", stored: false }),
    );
  });

  it("reports a record this browser can never open again as unreadable", async () => {
    await updateWebPinRecord((r) => ({ ...r, hash: "PIN4:x", enabled: true }));
    mockDeviceKey.decryptResult = "null";
    await expect(readWebPinRecordState()).resolves.toEqual({ kind: "unreadable" });
  });

  it("reports an undecidable read as unavailable and never overwrites it", async () => {
    await updateWebPinRecord((r) => ({ ...r, hash: "PIN4:x", enabled: true }));
    const before = await AsyncStorage.getItem(WEB_PIN_RECORD_KEY);
    mockDeviceKey.decryptResult = "throw";

    await expect(readWebPinRecordState()).resolves.toEqual({ kind: "unavailable" });
    await expect(updateWebPinRecord((r) => ({ ...r, failedAttempts: 9 }))).rejects.toBeInstanceOf(
      WebPinRecordUnreadableError,
    );
    expect(await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)).toBe(before);
  });

  it("treats tampered plain JSON as unreadable, not as a record", async () => {
    await AsyncStorage.setItem(WEB_PIN_RECORD_KEY, JSON.stringify({ enabled: false }));
    await expect(readWebPinRecordState()).resolves.toEqual({ kind: "unreadable" });
  });

  it("clears the record", async () => {
    await updateWebPinRecord((r) => ({ ...r, hash: "PIN4:x", enabled: true }));
    await clearWebPinRecord();
    expect(await AsyncStorage.getItem(WEB_PIN_RECORD_KEY)).toBeNull();
  });

  it("serialises concurrent updates under the Web Lock, so no failed attempt is lost", async () => {
    let tail = Promise.resolve();
    const request = jest.fn(<T>(_name: string, task: () => Promise<T>): Promise<T> => {
      const run = tail.then(task);
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    });
    const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { ...(globalThis.navigator ?? {}), locks: { request } },
    });
    try {
      await updateWebPinRecord((r) => ({ ...r, hash: "PIN4:x", enabled: true }));
      // Two tabs counting a wrong PIN at the same moment.
      await Promise.all([
        updateWebPinRecord((r) => ({ ...r, failedAttempts: r.failedAttempts + 1 })),
        updateWebPinRecord((r) => ({ ...r, failedAttempts: r.failedAttempts + 1 })),
      ]);
      expect((await readWebPinRecord()).failedAttempts).toBe(2);
      expect(request).toHaveBeenCalledWith("munib-pin-lock-record", expect.any(Function));
    } finally {
      if (previous) Object.defineProperty(globalThis, "navigator", previous);
      else delete (globalThis as Record<string, unknown>).navigator;
    }
  });

  it("tells the other tabs about a changed record, but not itself", async () => {
    const heardHere = jest.fn();
    subscribePinLockMessages(heardHere);
    const otherTab = new FakeChannel(PIN_LOCK_CHANNEL);
    const heardThere = jest.fn();
    otherTab.onmessage = (event) => heardThere(event.data);

    await updateWebPinRecord((r) => ({ ...r, enabled: true }));
    postPinLockMessage({ type: "unlocked" });

    expect(heardThere).toHaveBeenCalledWith({ type: "record" });
    expect(heardThere).toHaveBeenCalledWith({ type: "unlocked" });
    expect(heardHere).not.toHaveBeenCalled();

    otherTab.postMessage({ type: "locked" });
    otherTab.postMessage({ type: "something-else" });
    expect(heardHere).toHaveBeenCalledTimes(1);
    expect(heardHere).toHaveBeenCalledWith({ type: "locked" });
  });

  it("knows when the device key only lives for this page (private browsing)", async () => {
    await expect(isWebPinRecordSessionOnly()).resolves.toBe(false);
    mockDeviceKey.state = "session";
    await expect(isWebPinRecordSessionOnly()).resolves.toBe(true);
  });
});
