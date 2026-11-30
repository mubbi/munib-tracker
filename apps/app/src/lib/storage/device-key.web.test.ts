import { webcrypto } from "node:crypto";

import type { WebKeyStore } from "@/lib/vault/crypto.web";

import * as nativeDeviceKey from "./device-key.native";
import * as webDeviceKey from "./device-key.web";
import {
  configureWebDeviceKeyStore,
  DeviceKeyUnavailableError,
  decryptLocal,
  encryptLocal,
  getDeviceKeyState,
  resetDeviceKeyCache,
} from "./device-key.web";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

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

/** In-memory stand-in for IndexedDB (structured clone keeps CryptoKey objects as-is). */
function memoryIdb(): WebKeyStore & { map: Map<string, unknown>; broken: boolean } {
  const map = new Map<string, unknown>();
  const store = {
    map,
    broken: false,
    get: async (name: string) => {
      if (store.broken) throw new Error("IndexedDB unavailable");
      return map.get(name);
    },
    put: async (name: string, value: unknown) => {
      if (store.broken) throw new Error("IndexedDB unavailable");
      map.set(name, value);
    },
    delete: async (name: string) => {
      map.delete(name);
    },
  };
  return store;
}

const PIN_RECORD = JSON.stringify({ hash: "pin-hash-value", salt: "pin-salt" });

let idb = memoryIdb();
let warn: jest.SpyInstance;

beforeEach(() => {
  idb = memoryIdb();
  configureWebDeviceKeyStore(idb);
  warn = jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

describe("web device key (2026-11-30)", () => {
  it("exports the same API as the native module", () => {
    for (const name of [
      "DeviceKeyUnavailableError",
      "decryptLocal",
      "encryptLocal",
      "getDeviceKeyState",
      "isLocalEnvelope",
      "resetDeviceKeyCache",
    ]) {
      expect(typeof (webDeviceKey as Record<string, unknown>)[name]).toBe("function");
      expect(typeof (nativeDeviceKey as Record<string, unknown>)[name]).toBe("function");
    }
  });

  it("keeps a non-extractable key in IndexedDB and round-trips through it", async () => {
    await expect(getDeviceKeyState()).resolves.toBe("absent");

    const envelope = await encryptLocal("app-lock", PIN_RECORD);
    expect(JSON.stringify(envelope)).not.toContain("pin-hash-value");
    const key = idb.map.get("local-device-key") as CryptoKey;
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key.extractable).toBe(false);
    await expect(getDeviceKeyState()).resolves.toBe("ready");

    // After a reload the same key opens it.
    resetDeviceKeyCache();
    await expect(decryptLocal("app-lock", envelope)).resolves.toBe(PIN_RECORD);
    // Bound to its context.
    await expect(decryptLocal("other", envelope)).resolves.toBeNull();
  });

  it("treats a value as gone for good once site data (the key) is cleared", async () => {
    const envelope = await encryptLocal("app-lock", PIN_RECORD);
    idb.map.clear();
    resetDeviceKeyCache();
    await expect(getDeviceKeyState()).resolves.toBe("absent");
    await expect(decryptLocal("app-lock", envelope)).resolves.toBeNull();
  });

  it("adopts the key another tab created at the same time", async () => {
    const other = await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    const put = idb.put;
    idb.put = async (name, value) => {
      await put(name, value);
      idb.map.set(name, other); // the other tab's put lands last
    };
    const envelope = await encryptLocal("app-lock", PIN_RECORD);
    idb.put = put;
    resetDeviceKeyCache();
    await expect(decryptLocal("app-lock", envelope)).resolves.toBe(PIN_RECORD);
  });

  describe("IndexedDB unavailable (private browsing)", () => {
    it("falls back to a key for this page session, still encrypted, with a warning", async () => {
      idb.broken = true;
      const envelope = await encryptLocal("app-lock", PIN_RECORD);
      expect(JSON.stringify(envelope)).not.toContain("pin-hash-value");
      await expect(getDeviceKeyState()).resolves.toBe("session");
      await expect(decryptLocal("app-lock", envelope)).resolves.toBe(PIN_RECORD);
      expect(warn).toHaveBeenCalled();
    });

    it("reports a value of the persistent key as unavailable, never as gone", async () => {
      const envelope = await encryptLocal("app-lock", PIN_RECORD);
      idb.broken = true;
      resetDeviceKeyCache();

      await expect(decryptLocal("app-lock", envelope)).rejects.toBeInstanceOf(
        DeviceKeyUnavailableError,
      );
      // Even after the session key exists.
      await encryptLocal("other", "x");
      await expect(decryptLocal("app-lock", envelope)).rejects.toBeInstanceOf(
        DeviceKeyUnavailableError,
      );

      idb.broken = false;
      resetDeviceKeyCache();
      await expect(decryptLocal("app-lock", envelope)).resolves.toBe(PIN_RECORD);
    });

    it("falls back when the key can't be written either", async () => {
      const put = idb.put;
      idb.put = async () => {
        throw new Error("QuotaExceededError");
      };
      const envelope = await encryptLocal("app-lock", PIN_RECORD);
      idb.put = put;
      await expect(getDeviceKeyState()).resolves.toBe("session");
      await expect(decryptLocal("app-lock", envelope)).resolves.toBe(PIN_RECORD);
    });
  });
});

describe("private stores sealed on web", () => {
  it("seals, migrates and reads back through the web key", async () => {
    let result: { stored: string | null; read: unknown; migrated: string | null } | undefined;
    const web = memoryIdb();
    await new Promise<void>((resolve, reject) => {
      jest.isolateModules(() => {
        jest.doMock("@/lib/storage/device-key", () => require("./device-key.web"));
        const key = require("./device-key.web") as typeof import("./device-key.web");
        const seal = require("@/db/device-seal") as typeof import("@/db/device-seal");
        const store = require("@/db/store") as typeof import("@/db/store");
        const { DB_KEYS } = require("@/db/keys") as typeof import("@/db/keys");
        const AsyncStorage = (
          require("@react-native-async-storage/async-storage") as {
            default: {
              getItem(k: string): Promise<string | null>;
              setItem(k: string, v: string): Promise<void>;
            };
          }
        ).default;
        key.configureWebDeviceKeyStore(web);
        seal.configureDeviceSeal({ enabled: true });
        (async () => {
          await store.writeJSON(DB_KEYS.khushuJournal, { a: { note: "private reflection" } });
          const stored = await AsyncStorage.getItem(DB_KEYS.khushuJournal);
          const read = await store.readJSON(DB_KEYS.khushuJournal, {});
          await AsyncStorage.setItem(
            DB_KEYS.fastingDayClaims,
            JSON.stringify({ "2026-02-18|op": { date: "2026-02-18", op: "op", at: "t" } }),
          );
          await seal.sealPrivateStoresAtRest();
          const migrated = await AsyncStorage.getItem(DB_KEYS.fastingDayClaims);
          result = { stored, read, migrated };
        })().then(resolve, reject);
      });
    });
    expect(result?.stored).not.toContain("private reflection");
    expect(result?.stored).toContain("__munibDeviceSealed");
    expect(result?.read).toEqual({ a: { note: "private reflection" } });
    expect(result?.migrated).not.toContain("2026-02-18");
    expect(web.map.get("local-device-key")).toBeInstanceOf(CryptoKey);
  });
});
