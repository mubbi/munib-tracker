import { webcrypto } from "node:crypto";

import type { WebKeyStore } from "@/lib/vault/crypto.web";

import {
  configureWebDeviceKeyStore,
  DeviceKeyUnavailableError,
  decryptLocal,
  encryptLocal,
  getDeviceKeyState,
  resetDeviceKeyCache,
} from "./device-key.web";

/**
 * Web device key edge cases: the real IndexedDB key store when the browser
 * has none, missing WebCrypto pieces, a key that won't persist or can't
 * encrypt, and concurrent loads / creates racing a page reload.
 */

// Jest's environment may not expose WebCrypto globals; use Node's implementation.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}
if (typeof globalThis.CryptoKey === "undefined") {
  Object.defineProperty(globalThis, "CryptoKey", {
    value: (webcrypto as unknown as { CryptoKey: unknown }).CryptoKey,
    configurable: true,
  });
}

const KEY_NAME = "local-device-key";

function memoryIdb(): WebKeyStore & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (name: string) => map.get(name),
    put: async (name: string, value: unknown) => {
      map.set(name, value);
    },
    delete: async (name: string) => {
      map.delete(name);
    },
  };
}

function generateKey(usages: KeyUsage[]): Promise<CryptoKey> {
  return webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, usages);
}

/** Runs `body` with `globalThis.crypto` replaced by `value`. */
async function withCrypto<T>(value: unknown, body: () => Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value, configurable: true });
  try {
    return await body();
  } finally {
    if (original) Object.defineProperty(globalThis, "crypto", original);
  }
}

/** Lets pending promises (including WebCrypto's off-thread work) run until `done()`. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !done(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(done()).toBe(true);
}

let warn: jest.SpyInstance;

beforeEach(() => {
  warn = jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

describe("IndexedDB key store", () => {
  it("falls back to a page-session key when the browser has no IndexedDB", async () => {
    expect(typeof indexedDB).toBe("undefined");
    configureWebDeviceKeyStore(null);
    await expect(getDeviceKeyState()).resolves.toBe("session");
    const envelope = await encryptLocal("ctx", "secret");
    await expect(decryptLocal("ctx", envelope)).resolves.toBe("secret");
  });

  it("falls back to a page-session key when the new key doesn't read back", async () => {
    const idb = memoryIdb();
    idb.put = jest.fn(async () => {}); // the write is silently lost
    configureWebDeviceKeyStore(idb);
    const envelope = await encryptLocal("ctx", "secret");
    expect(idb.put).toHaveBeenCalledWith(KEY_NAME, expect.any(CryptoKey));
    await expect(getDeviceKeyState()).resolves.toBe("session");
    await expect(decryptLocal("ctx", envelope)).resolves.toBe("secret");
  });
});

describe("missing or failing WebCrypto", () => {
  beforeEach(() => {
    configureWebDeviceKeyStore(memoryIdb());
  });

  it("is unavailable when the key can't be generated (no SubtleCrypto)", async () => {
    const getRandomValues = webcrypto.getRandomValues.bind(webcrypto);
    await withCrypto({ getRandomValues }, async () => {
      await expect(encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
    });
  });

  it("is unavailable without getRandomValues for the IV", async () => {
    await withCrypto({ subtle: webcrypto.subtle }, async () => {
      await expect(encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
    });
  });

  it("is unavailable when the stored key can't encrypt", async () => {
    const idb = memoryIdb();
    idb.map.set(KEY_NAME, await generateKey(["decrypt"]));
    configureWebDeviceKeyStore(idb);
    await expect(getDeviceKeyState()).resolves.toBe("ready");
    await expect(encryptLocal("ctx", "secret")).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
  });
});

describe("decryptLocal input", () => {
  it.each([null, "text", { v: 1, iv: 1, ct: "" }])(
    "reads %p (not an envelope) as unreadable without touching the key",
    async (value) => {
      const idb = memoryIdb();
      const get = jest.spyOn(idb, "get");
      configureWebDeviceKeyStore(idb);
      await expect(decryptLocal("ctx", value)).resolves.toBeNull();
      expect(get).not.toHaveBeenCalled();
    },
  );
});

describe("decryptLocal outcomes", () => {
  async function sealedElsewhere() {
    configureWebDeviceKeyStore(memoryIdb());
    return encryptLocal("ctx", "secret");
  }

  it("reads as unreadable without a key, or when it doesn't authenticate", async () => {
    const envelope = await sealedElsewhere();
    configureWebDeviceKeyStore(memoryIdb());
    await expect(decryptLocal("ctx", envelope)).resolves.toBeNull();
    await encryptLocal("ctx", "other key");
    await expect(decryptLocal("ctx", envelope)).resolves.toBeNull();
  });

  it("is undecided (unavailable) under a page-session key", async () => {
    const envelope = await sealedElsewhere();
    const idb = memoryIdb();
    idb.get = async () => {
      throw new Error("IndexedDB unavailable");
    };
    configureWebDeviceKeyStore(idb);
    await expect(decryptLocal("ctx", envelope)).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
    await encryptLocal("ctx", "session key");
    await expect(decryptLocal("ctx", envelope)).rejects.toBeInstanceOf(DeviceKeyUnavailableError);
  });
});

describe("concurrency", () => {
  /** A key store whose reads resolve only when the test says so. */
  function deferredIdb(initial: unknown) {
    const idb = memoryIdb();
    if (initial !== undefined) idb.map.set(KEY_NAME, initial);
    const pending: Array<() => void> = [];
    const get = jest.fn(
      (name: string) =>
        new Promise<unknown>((resolve) => {
          pending.push(() => resolve(idb.map.get(name)));
        }),
    );
    idb.get = get;
    return {
      idb,
      get,
      flush: () => {
        for (const resolve of pending.splice(0)) resolve();
      },
    };
  }

  it("shares one key-store read between concurrent callers", async () => {
    const deferred = deferredIdb(await generateKey(["encrypt", "decrypt"]));
    configureWebDeviceKeyStore(deferred.idb);
    const first = getDeviceKeyState();
    const second = getDeviceKeyState();
    await until(() => deferred.get.mock.calls.length > 0);
    expect(deferred.get).toHaveBeenCalledTimes(1);
    deferred.flush();
    await expect(Promise.all([first, second])).resolves.toEqual(["ready", "ready"]);
  });

  it("keeps a newer read when an older one (from before a reload) settles", async () => {
    const deferred = deferredIdb(undefined);
    configureWebDeviceKeyStore(deferred.idb);
    const before = getDeviceKeyState();
    await until(() => deferred.get.mock.calls.length === 1);
    resetDeviceKeyCache();
    const after = getDeviceKeyState();
    await until(() => deferred.get.mock.calls.length === 2);
    deferred.flush();
    await expect(Promise.all([before, after])).resolves.toEqual(["absent", "absent"]);
  });

  it("creates one key for concurrent first writes", async () => {
    const idb = memoryIdb();
    const put = jest.spyOn(idb, "put");
    configureWebDeviceKeyStore(idb);
    const [a, b] = await Promise.all([encryptLocal("ctx", "one"), encryptLocal("ctx", "two")]);
    expect(put).toHaveBeenCalledTimes(1);
    resetDeviceKeyCache();
    await expect(decryptLocal("ctx", a)).resolves.toBe("one");
    await expect(decryptLocal("ctx", b)).resolves.toBe("two");
  });

  it("keeps a newer create when an older one (from before a reload) settles", async () => {
    const idb = memoryIdb();
    const realPut = idb.put;
    const releases: Array<() => void> = [];
    const put = jest.fn(
      (name: string, value: unknown) =>
        new Promise<void>((resolve) => {
          releases.push(() => {
            realPut(name, value).then(resolve);
          });
        }),
    );
    idb.put = put;
    configureWebDeviceKeyStore(idb);
    const before = encryptLocal("ctx", "one");
    await until(() => put.mock.calls.length === 1);
    resetDeviceKeyCache();
    const after = encryptLocal("ctx", "two");
    await until(() => put.mock.calls.length === 2);
    for (const release of releases.splice(0)) release();
    const [a, b] = await Promise.all([before, after]);
    // The last write wins in IndexedDB; both creators read back and adopt it.
    resetDeviceKeyCache();
    await expect(decryptLocal("ctx", b)).resolves.toBe("two");
    expect(a).toMatchObject({ v: 1 });
  });
});
