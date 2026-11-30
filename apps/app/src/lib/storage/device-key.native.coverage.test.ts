import { vaultCrypto } from "@/lib/vault/crypto";
import { bytesToBase64 } from "@/lib/vault/encoding";
import { VaultError } from "@/lib/vault/errors";
import { defined } from "@/test-support/assert";

import {
  configureDeviceKeyStore,
  DEVICE_KEY_SECURE_KEY,
  type DeviceKeySecretStore,
  DeviceKeyUnavailableError,
  decryptLocal,
  encryptLocal,
  getDeviceKeyState,
  resetDeviceKeyCache,
} from "./device-key.native";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

type SecureStoreModule = typeof import("expo-secure-store");

const mockGetItemAsync = jest.fn<
  ReturnType<SecureStoreModule["getItemAsync"]>,
  Parameters<SecureStoreModule["getItemAsync"]>
>();
const mockSetItemAsync = jest.fn<
  ReturnType<SecureStoreModule["setItemAsync"]>,
  Parameters<SecureStoreModule["setItemAsync"]>
>();
const mockCaptureAppException = jest.fn();
const AFTER_FIRST_UNLOCK = 1;

jest.mock("@/lib/sentry", () => ({ captureAppException: mockCaptureAppException }));
jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: AFTER_FIRST_UNLOCK,
  getItemAsync: mockGetItemAsync,
  setItemAsync: mockSetItemAsync,
}));

/**
 * Native device key edge cases: the real expo-secure-store adapter (keychain
 * errors), malformed stored keys, crypto that can't load, and concurrent
 * loads / creates racing a relaunch.
 */

const getItemAsync = mockGetItemAsync;
const setItemAsync = mockSetItemAsync;
const capture = mockCaptureAppException;

/**
 * `jest.setup.ts` preloads `@/db` (and with it this module) before the mocks
 * above exist, so the SecureStore adapter is exercised on a fresh copy.
 */
function freshDeviceKey(): typeof import("./device-key.native") {
  let mod: typeof import("./device-key.native") | undefined;
  jest.isolateModules(() => {
    mod = require("./device-key.native") as typeof import("./device-key.native");
  });
  return defined(mod, "isolated device-key.native");
}

const ACCESS_DENIED = new Error("User interaction is not allowed.");
const KEY_32 = bytesToBase64(new Uint8Array(32).fill(7));

/** A keychain in memory backed by the mocked expo-secure-store. */
function memorySecureStore(): Map<string, string> {
  const map = new Map<string, string>();
  getItemAsync.mockImplementation(async (key) => map.get(key) ?? null);
  setItemAsync.mockImplementation(async (key, value) => {
    map.set(key, value);
  });
  return map;
}

/** A key store whose `get` / `set` resolve only when the test says so. */
function deferredStore(initial: string | null) {
  let value = initial;
  const pendingGets: Array<() => void> = [];
  const store: DeviceKeySecretStore = {
    get: jest.fn(
      () =>
        new Promise<string | null>((resolve) => {
          pendingGets.push(() => resolve(value));
        }),
    ),
    set: jest.fn(async (next: string) => {
      value = next;
    }),
  };
  return {
    store,
    /** Resolves every pending `get` with the current value. */
    flushGets: () => {
      for (const resolve of pendingGets.splice(0)) resolve();
    },
    pendingGets: () => pendingGets.length,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

afterEach(() => {
  jest.restoreAllMocks();
  getItemAsync.mockReset();
  setItemAsync.mockReset();
  capture.mockReset();
});

describe("expo-secure-store adapter", () => {
  let fresh: typeof import("./device-key.native");

  beforeEach(() => {
    fresh = freshDeviceKey();
  });

  it("creates the key in SecureStore, this device only, and reads it back", async () => {
    const map = memorySecureStore();
    await expect(fresh.getDeviceKeyState()).resolves.toBe("absent");

    const envelope = await fresh.encryptLocal("ctx", "secret");
    expect(map.get(DEVICE_KEY_SECURE_KEY)).toEqual(expect.any(String));
    expect(setItemAsync).toHaveBeenCalledWith(DEVICE_KEY_SECURE_KEY, expect.any(String), {
      keychainAccessible: AFTER_FIRST_UNLOCK,
    });
    fresh.resetDeviceKeyCache();
    await expect(fresh.getDeviceKeyState()).resolves.toBe("ready");
    await expect(fresh.decryptLocal("ctx", envelope)).resolves.toBe("secret");
  });

  it("reports a locked keychain on read as unavailable without a Sentry event", async () => {
    getItemAsync.mockRejectedValue(ACCESS_DENIED);
    await expect(fresh.getDeviceKeyState()).rejects.toBeInstanceOf(fresh.DeviceKeyUnavailableError);
    expect(capture).not.toHaveBeenCalled();
  });

  it("reports any other read failure as unavailable and to Sentry", async () => {
    const failure = new Error("keystore exploded");
    getItemAsync.mockRejectedValue(failure);
    await expect(fresh.getDeviceKeyState()).rejects.toBeInstanceOf(fresh.DeviceKeyUnavailableError);
    expect(capture).toHaveBeenCalledWith(failure, {
      tags: { area: "device-key", phase: "get" },
    });
  });

  it("reports a locked keychain on write as unavailable without a Sentry event", async () => {
    getItemAsync.mockResolvedValue(null);
    setItemAsync.mockRejectedValue(ACCESS_DENIED);
    await expect(fresh.encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(
      fresh.DeviceKeyUnavailableError,
    );
    expect(capture).not.toHaveBeenCalled();
  });

  it("reports any other write failure as unavailable and to Sentry", async () => {
    const failure = new Error("disk full");
    getItemAsync.mockResolvedValue(null);
    setItemAsync.mockRejectedValue(failure);
    await expect(fresh.encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(
      fresh.DeviceKeyUnavailableError,
    );
    expect(capture).toHaveBeenCalledWith(failure, {
      tags: { area: "device-key", phase: "set" },
    });
  });
});

describe("stored key validation", () => {
  it.each([
    ["the wrong length", bytesToBase64(new Uint8Array(16).fill(1))],
    ["not base64", "%%%%"],
  ])("treats a stored key of %s as absent", async (_label, stored) => {
    configureDeviceKeyStore({ get: async () => stored, set: async () => {} });
    await expect(getDeviceKeyState()).resolves.toBe("absent");
  });

  it("fails creation when the new key doesn't read back (didn't persist)", async () => {
    const store: DeviceKeySecretStore = { get: jest.fn(async () => null), set: jest.fn() };
    configureDeviceKeyStore(store);
    await expect(encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
    expect(store.set).toHaveBeenCalledTimes(1);
  });
});

describe("crypto failures", () => {
  beforeEach(() => {
    configureDeviceKeyStore({ get: async () => KEY_32, set: async () => {} });
  });

  it("maps quick-crypto that can't load (vault-unavailable) to unavailable", async () => {
    jest.spyOn(vaultCrypto, "randomBytes").mockImplementation(() => {
      throw new VaultError("vault-unavailable");
    });
    await expect(encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
  });

  it("passes an unavailable error from crypto through as-is", async () => {
    const unavailable = new DeviceKeyUnavailableError();
    jest.spyOn(vaultCrypto, "randomBytes").mockImplementation(() => {
      throw unavailable;
    });
    await expect(encryptLocal("ctx", "secret")).rejects.toBe(unavailable);
  });

  it.each([
    ["another vault error", new VaultError("vault-corrupt")],
    ["a plain error", new Error("rng broke")],
  ])("rethrows %s from randomBytes unchanged", async (_label, failure) => {
    jest.spyOn(vaultCrypto, "randomBytes").mockImplementation(() => {
      throw failure;
    });
    await expect(encryptLocal("ctx", "secret")).rejects.toBe(failure);
  });

  it("maps an encrypt failure of quick-crypto to unavailable", async () => {
    jest.spyOn(vaultCrypto, "aesGcmEncrypt").mockRejectedValue(new VaultError("vault-unavailable"));
    await expect(encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
  });

  it("rethrows any other encrypt failure unchanged", async () => {
    const failure = new Error("cipher broke");
    jest.spyOn(vaultCrypto, "aesGcmEncrypt").mockRejectedValue(failure);
    await expect(encryptLocal("ctx", "secret")).rejects.toBe(failure);
  });

  it("maps a decrypt failure of quick-crypto to unavailable, anything else to unreadable", async () => {
    const envelope = await encryptLocal("ctx", "secret");
    jest
      .spyOn(vaultCrypto, "aesGcmDecrypt")
      .mockRejectedValueOnce(new VaultError("vault-unavailable"))
      .mockRejectedValueOnce(new VaultError("vault-corrupt"));
    await expect(decryptLocal("ctx", envelope)).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
    await expect(decryptLocal("ctx", envelope)).resolves.toBeNull();
  });
});

describe("decryptLocal input", () => {
  it.each([null, "text", { v: 2, iv: "", ct: "" }])(
    "reads %p (not an envelope) as unreadable without touching the key",
    async (value) => {
      const store: DeviceKeySecretStore = { get: jest.fn(async () => KEY_32), set: jest.fn() };
      configureDeviceKeyStore(store);
      await expect(decryptLocal("ctx", value)).resolves.toBeNull();
      expect(store.get).not.toHaveBeenCalled();
    },
  );

  it("reads an envelope as unreadable when this device has no key (and creates none)", async () => {
    configureDeviceKeyStore({ get: async () => KEY_32, set: async () => {} });
    const envelope = await encryptLocal("ctx", "secret");
    const store: DeviceKeySecretStore = { get: jest.fn(async () => null), set: jest.fn() };
    configureDeviceKeyStore(store);
    await expect(decryptLocal("ctx", envelope)).resolves.toBeNull();
    expect(store.set).not.toHaveBeenCalled();
  });
});

describe("concurrency", () => {
  it("shares one key-store read between concurrent callers", async () => {
    const deferred = deferredStore(KEY_32);
    configureDeviceKeyStore(deferred.store);
    const first = getDeviceKeyState();
    const second = getDeviceKeyState();
    expect(deferred.store.get).toHaveBeenCalledTimes(1);
    deferred.flushGets();
    await expect(Promise.all([first, second])).resolves.toEqual(["ready", "ready"]);
  });

  it("keeps a newer read when an older one (from before a relaunch) settles", async () => {
    const deferred = deferredStore(null);
    configureDeviceKeyStore(deferred.store);
    const before = getDeviceKeyState();
    resetDeviceKeyCache();
    const after = getDeviceKeyState();
    expect(deferred.pendingGets()).toBe(2);
    deferred.flushGets();
    await expect(Promise.all([before, after])).resolves.toEqual(["absent", "absent"]);
  });

  it("creates one key for concurrent first writes", async () => {
    let value: string | null = null;
    const store: DeviceKeySecretStore = {
      get: jest.fn(async () => value),
      set: jest.fn(async (next: string) => {
        value = next;
      }),
    };
    configureDeviceKeyStore(store);
    const [a, b] = await Promise.all([encryptLocal("ctx", "one"), encryptLocal("ctx", "two")]);
    expect(store.set).toHaveBeenCalledTimes(1);
    resetDeviceKeyCache();
    await expect(decryptLocal("ctx", a)).resolves.toBe("one");
    await expect(decryptLocal("ctx", b)).resolves.toBe("two");
  });

  it("keeps a newer create when an older one (from before a relaunch) settles", async () => {
    let value: string | null = null;
    let releaseSet: () => void = () => {};
    const store: DeviceKeySecretStore = {
      get: jest.fn(async () => value),
      set: jest.fn(
        (next: string) =>
          new Promise<void>((resolve) => {
            releaseSet = () => {
              value = next;
              resolve();
            };
          }),
      ),
    };
    configureDeviceKeyStore(store);
    const before = encryptLocal("ctx", "one");
    await settle();
    expect(store.set).toHaveBeenCalledTimes(1);
    const releaseFirst = releaseSet;
    resetDeviceKeyCache();
    const after = encryptLocal("ctx", "two");
    await settle();
    expect(store.set).toHaveBeenCalledTimes(2);
    releaseFirst();
    await expect(before).resolves.toMatchObject({ v: 1 });
    releaseSet();
    await expect(after).resolves.toMatchObject({ v: 1 });
  });
});
