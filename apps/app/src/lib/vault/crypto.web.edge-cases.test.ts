import { webcrypto } from "node:crypto";

import type { WebKeyStore } from "./crypto.web";

type WebCryptoModule = typeof import("./crypto.web");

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

const realCrypto = globalThis.crypto;

/** Swaps `globalThis.crypto` for the duration of one test. */
function setCrypto(value: unknown): void {
  Object.defineProperty(globalThis, "crypto", { value, configurable: true });
}

function memoryKeyStore(): WebKeyStore & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (name) => map.get(name),
    put: async (name, value) => {
      map.set(name, value);
    },
    delete: async (name) => {
      map.delete(name);
    },
  };
}

/** Async IndexedDB stand-in with one key/value store; `fail` makes the next request error. */
function installFakeIndexedDb() {
  const control = {
    data: new Map<unknown, unknown>(),
    created: [] as string[],
    existingStores: [] as string[],
    failOpen: false as Error | null | false,
  };
  type Req = {
    result?: unknown;
    error: Error | null;
    onsuccess?: () => void;
    onerror?: () => void;
    onupgradeneeded?: () => void;
  };
  const settle = (run: () => unknown): Req => {
    const request: Req = { error: null };
    setTimeout(() => {
      request.result = run();
      request.onsuccess?.();
    }, 0);
    return request;
  };
  const stores = new Set<string>();
  const store = {
    get: (key: unknown) => settle(() => control.data.get(key)),
    put: (value: unknown, key: unknown) => settle(() => control.data.set(key, value)),
    delete: (key: unknown) => settle(() => control.data.delete(key)),
  };
  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => {
      stores.add(name);
      control.created.push(name);
    },
    transaction: () => ({ objectStore: () => store }),
  };
  const indexedDB = {
    open: jest.fn(() => {
      const request: Req = { error: null };
      setTimeout(() => {
        if (control.failOpen !== false) {
          request.error = control.failOpen;
          control.failOpen = false;
          request.onerror?.();
          return;
        }
        for (const name of control.existingStores) stores.add(name);
        request.result = db;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    }),
  };
  Object.defineProperty(globalThis, "indexedDB", { value: indexedDB, configurable: true });
  return { control, indexedDB };
}

/** A fresh copy of the module (the IndexedDB handle is module state). */
function loadModule(): WebCryptoModule {
  let loaded: WebCryptoModule | undefined;
  jest.isolateModules(() => {
    loaded = require("./crypto.web") as WebCryptoModule;
  });
  return loaded as WebCryptoModule;
}

describe("web vault crypto (edge cases)", () => {
  afterEach(() => {
    setCrypto(realCrypto);
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
  });

  describe("indexedDbKeyStore", () => {
    it("rejects as unavailable without IndexedDB", async () => {
      const { indexedDbKeyStore } = loadModule();
      await expect(indexedDbKeyStore.get("k")).rejects.toMatchObject({
        code: "vault-unavailable",
      });
    });

    it("creates its object store once and round-trips values", async () => {
      const { control, indexedDB } = installFakeIndexedDb();
      const { indexedDbKeyStore } = loadModule();

      await indexedDbKeyStore.put("k", { a: 1 });
      await expect(indexedDbKeyStore.get("k")).resolves.toEqual({ a: 1 });
      await indexedDbKeyStore.delete("k");
      await expect(indexedDbKeyStore.get("k")).resolves.toBeUndefined();
      expect(control.created).toEqual(["keys"]);
      expect(indexedDB.open).toHaveBeenCalledTimes(1);
    });

    it("keeps an existing object store", async () => {
      const { control } = installFakeIndexedDb();
      control.existingStores = ["keys"];
      const { indexedDbKeyStore } = loadModule();
      await indexedDbKeyStore.put("k", 1);
      expect(control.created).toEqual([]);
    });

    it("reopens after a failed open and maps a missing error to unavailable", async () => {
      const { control, indexedDB } = installFakeIndexedDb();
      const { indexedDbKeyStore } = loadModule();

      control.failOpen = null;
      await expect(indexedDbKeyStore.get("k")).rejects.toMatchObject({
        code: "vault-unavailable",
      });
      control.failOpen = new Error("blocked");
      await expect(indexedDbKeyStore.get("k")).rejects.toThrow("blocked");
      await expect(indexedDbKeyStore.get("k")).resolves.toBeUndefined();
      expect(indexedDB.open).toHaveBeenCalledTimes(3);
    });
  });

  describe("backend", () => {
    it("refuses random bytes without getRandomValues", () => {
      const { createWebVaultCrypto } = loadModule();
      const web = createWebVaultCrypto(memoryKeyStore());
      setCrypto(undefined);
      expect(() => web.randomBytes(4)).toThrow(
        expect.objectContaining({ code: "vault-unavailable" }),
      );
    });

    it("refuses AES without SubtleCrypto", async () => {
      const { createWebVaultCrypto } = loadModule();
      const web = createWebVaultCrypto(memoryKeyStore());
      setCrypto({ getRandomValues: realCrypto.getRandomValues.bind(realCrypto) });
      await expect(
        web.aesGcmEncrypt(
          new Uint8Array(32),
          new Uint8Array(12),
          new Uint8Array(1),
          new Uint8Array(),
        ),
      ).rejects.toMatchObject({ code: "vault-unavailable" });
    });

    it("reuses the device key when saving a new DEK", async () => {
      const { createWebVaultCrypto } = loadModule();
      const keys = memoryKeyStore();
      const web = createWebVaultCrypto(keys);
      await web.saveDek(web.randomBytes(32));
      const deviceKey = keys.map.get("device-key");

      const next = web.randomBytes(32);
      await web.saveDek(next);
      expect(keys.map.get("device-key")).toBe(deviceKey);
      await expect(web.loadDek()).resolves.toEqual(next);
    });

    it("returns null when the wrapped DEK no longer decrypts", async () => {
      const { createWebVaultCrypto } = loadModule();
      const keys = memoryKeyStore();
      const web = createWebVaultCrypto(keys);
      await web.saveDek(web.randomBytes(32));
      const wrapped = keys.map.get("wrapped-dek") as { iv: Uint8Array; ct: Uint8Array };
      const ct = Uint8Array.from(wrapped.ct);
      ct[0] = (ct[0] ?? 0) ^ 0xff;
      keys.map.set("wrapped-dek", { iv: wrapped.iv, ct });
      await expect(web.loadDek()).resolves.toBeNull();
    });

    it("returns null when the stored values have the wrong shape", async () => {
      const { createWebVaultCrypto } = loadModule();
      const keys = memoryKeyStore();
      const web = createWebVaultCrypto(keys);
      await web.saveDek(web.randomBytes(32));
      keys.map.set("wrapped-dek", { iv: "not bytes", ct: new Uint8Array(4) });
      await expect(web.loadDek()).resolves.toBeNull();
      keys.map.set("wrapped-dek", null);
      await expect(web.loadDek()).resolves.toBeNull();
    });

    it("maps a key-store failure while saving to unavailable", async () => {
      const { createWebVaultCrypto } = loadModule();
      const keys = memoryKeyStore();
      keys.put = async () => {
        throw new DOMException("quota", "QuotaExceededError");
      };
      const web = createWebVaultCrypto(keys);
      await expect(web.saveDek(web.randomBytes(32))).rejects.toMatchObject({
        name: "VaultError",
        code: "vault-unavailable",
      });
    });

    it("passes a vault error raised while saving through", async () => {
      const { createWebVaultCrypto } = loadModule();
      const web = createWebVaultCrypto(memoryKeyStore());
      const dek = web.randomBytes(32);
      setCrypto({});
      await expect(web.saveDek(dek)).rejects.toMatchObject({
        name: "VaultError",
        code: "vault-unavailable",
      });
    });
  });
});
