import { webcrypto } from "node:crypto";

import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import {
  configureDeviceKeyStore,
  type DeviceKeySecretStore,
  encryptLocal,
  resetDeviceKeyCache,
} from "@/lib/storage/device-key";
import { vaultCrypto } from "@/lib/vault/crypto";
import type { WebKeyStore } from "@/lib/vault/crypto.web";
import { VaultError } from "@/lib/vault/errors";
import { defined } from "@/test-support/assert";

import {
  configureDeviceSeal,
  DEVICE_SEAL_PROPERTY,
  openStoredValue,
  sealForStorage,
  sealPrivateStoresAtRest,
} from "./device-seal";
import { readJSON, removeKeyTree, writeJSON, writeJSONIfSafe } from "./store";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

/**
 * Device seal edge cases (D53): odd stored shapes, private fields that clash
 * with plaintext ones, key-store failures that aren't "locked", a verify
 * mismatch in the start-up pass, and a web page-session key.
 */

const T0 = "2026-11-20T00:00:00.000Z";
const T1 = "2026-11-21T00:00:00.000Z";

const PREFS = DB_KEYS.userPreferences;
const LOGS = DB_KEYS.prayerLogs;
const KHUSHU = DB_KEYS.khushuJournal;

/** An in-memory keychain whose reads can fail with an arbitrary error. */
function memoryKeyStore() {
  let value: string | null = null;
  let failure: Error | null = null;
  const store: DeviceKeySecretStore = {
    get: async () => {
      if (failure) throw failure;
      return value;
    },
    set: async (next: string) => {
      value = next;
    },
  };
  return {
    store,
    failWith: (error: Error | null) => {
      failure = error;
    },
  };
}

let device = memoryKeyStore();

async function raw(key: string): Promise<string | null> {
  return AsyncStorage.getItem(key);
}

/** Stores `stored` (with `payload` sealed into it) as the raw row of `key`. */
async function storeSealed(
  key: string,
  stored: Record<string, unknown>,
  payload: string,
): Promise<void> {
  const envelope = await encryptLocal(key, payload);
  await AsyncStorage.setItem(key, JSON.stringify({ ...stored, [DEVICE_SEAL_PROPERTY]: envelope }));
}

beforeEach(async () => {
  await AsyncStorage.clear();
  device = memoryKeyStore();
  configureDeviceKeyStore(device.store);
  configureDeviceSeal({ enabled: true });
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(() => {
  configureDeviceSeal({ enabled: false });
});

describe("stored shapes", () => {
  it("stores a whole private value of null as plain null", async () => {
    await writeJSON(KHUSHU, null);
    expect(await raw(KHUSHU)).toBe("null");
  });

  it.each([
    ["an array", ["x"]],
    ["a string", "text"],
  ])("stores a field key holding %s as is", async (_label, value) => {
    await writeJSON(PREFS, value);
    expect(await raw(PREFS)).toBe(JSON.stringify(value));
  });

  it("reads a blob whose plaintext isn't JSON as unreadable", async () => {
    await storeSealed(KHUSHU, {}, "not json {");
    await expect(readJSON(KHUSHU, { fallback: true })).resolves.toEqual({ fallback: true });
    await expect(sealPrivateStoresAtRest()).resolves.toMatchObject({ discarded: [KHUSHU] });
    expect(await raw(KHUSHU)).toBeNull();
  });

  it("ignores a field blob that doesn't hold an object", async () => {
    await storeSealed(PREFS, { updatedAt: T0 }, JSON.stringify("hayd"));
    await expect(readJSON(PREFS, {})).resolves.toEqual({ updatedAt: T0 });
  });

  it("lets a plaintext field win over its sealed copy", async () => {
    await storeSealed(
      PREFS,
      { activeExcusedReason: "plain", updatedAt: T0 },
      JSON.stringify({ activeExcusedReason: "sealed" }),
    );
    await expect(readJSON(PREFS, {})).resolves.toEqual({
      activeExcusedReason: "plain",
      updatedAt: T0,
    });
  });

  it("leaves a field out when the sealed copy doesn't hold it", async () => {
    await storeSealed(PREFS, { updatedAt: T0 }, JSON.stringify({ other: "x" }));
    await expect(readJSON(PREFS, {})).resolves.toEqual({ updatedAt: T0 });
  });

  it("puts sealed entry fields back only on entries that are objects without one", async () => {
    await storeSealed(
      LOGS,
      {
        notAnEntry: "x",
        hasOwn: { id: "hasOwn", excusedReason: "plain" },
        needsOne: { id: "needsOne" },
      },
      JSON.stringify({
        notAnEntry: "hayd",
        hasOwn: "sealed",
        needsOne: "nifas",
        gone: "hayd",
      }),
    );
    await expect(readJSON(LOGS, {})).resolves.toEqual({
      notAnEntry: "x",
      hasOwn: { id: "hasOwn", excusedReason: "plain" },
      needsOne: { id: "needsOne", excusedReason: "nifas" },
    });
  });

  it("drops a damaged row that only looks sealed when nothing private is written", async () => {
    await AsyncStorage.setItem(PREFS, `{"${DEVICE_SEAL_PROPERTY}": broken`);
    await expect(sealForStorage(PREFS, { updatedAt: T1 })).resolves.toBe(
      JSON.stringify({ updatedAt: T1 }),
    );
  });
});

describe("key store failing with an unexpected error", () => {
  const boom = new Error("keystore exploded");

  it("fails a field read instead of dropping its private part", async () => {
    await storeSealed(PREFS, { updatedAt: T0 }, JSON.stringify({ activeExcusedReason: "hayd" }));
    const stored = JSON.parse(defined(await raw(PREFS), "sealed prefs row")) as unknown;
    resetDeviceKeyCache();
    device.failWith(boom);
    await expect(openStoredValue(PREFS, stored)).rejects.toBe(boom);
  });

  it("fails a plaintext-only write over a sealed blob instead of guessing", async () => {
    await storeSealed(PREFS, { updatedAt: T0 }, JSON.stringify({ activeExcusedReason: "hayd" }));
    resetDeviceKeyCache();
    device.failWith(boom);
    await expect(sealForStorage(PREFS, { updatedAt: T1 })).rejects.toBe(boom);
  });
});

describe("start-up pass", () => {
  it("leaves invalid JSON and values with nothing private alone", async () => {
    await AsyncStorage.setItem(KHUSHU, "{not json");
    await AsyncStorage.setItem(PREFS, JSON.stringify({ updatedAt: T0 }));
    const result = await sealPrivateStoresAtRest();
    expect(result.outcomes[KHUSHU]).toBe("unchanged");
    expect(result.outcomes[PREFS]).toBe("unchanged");
    expect(await raw(KHUSHU)).toBe("{not json");
  });

  it("seals values with nested arrays and verifies them", async () => {
    const journal = { a: { tags: ["calm", { why: "private reflection" }], note: null } };
    await AsyncStorage.setItem(KHUSHU, JSON.stringify(journal));
    await expect(sealPrivateStoresAtRest()).resolves.toMatchObject({
      outcomes: { [KHUSHU]: "sealed" },
    });
    expect(await raw(KHUSHU)).not.toContain("private reflection");
    await expect(readJSON(KHUSHU, {})).resolves.toEqual(journal);
  });

  it("keeps the plaintext when the sealed value doesn't open again", async () => {
    const journal = { a: { note: "private reflection" } };
    await AsyncStorage.setItem(KHUSHU, JSON.stringify(journal));
    jest.spyOn(vaultCrypto, "aesGcmDecrypt").mockRejectedValue(new VaultError("vault-corrupt"));
    const result = await sealPrivateStoresAtRest();
    expect(result.outcomes[KHUSHU]).toBe("failed");
    expect(result.discarded).toEqual([]);
    expect(await raw(KHUSHU)).toBe(JSON.stringify(journal));
  });
});

describe("store.ts sealed-key paths", () => {
  it("seals writeJSONIfSafe and removes the whole key tree in order", async () => {
    await expect(writeJSONIfSafe(KHUSHU, { a: { note: "private reflection" } })).resolves.toBe(
      true,
    );
    expect(await raw(KHUSHU)).toContain(DEVICE_SEAL_PROPERTY);
    expect(await raw(KHUSHU)).not.toContain("private reflection");

    const write = writeJSON(KHUSHU, { b: { note: "private reflection" } });
    const remove = removeKeyTree(KHUSHU);
    await Promise.all([write, remove]);
    expect(await raw(KHUSHU)).toBeNull();
  });
});

describe("web page-session key (IndexedDB unavailable)", () => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  }
  if (typeof globalThis.CryptoKey === "undefined") {
    Object.defineProperty(globalThis, "CryptoKey", {
      value: (webcrypto as unknown as { CryptoKey: unknown }).CryptoKey,
      configurable: true,
    });
  }

  function memoryIdb(): WebKeyStore & { broken: boolean } {
    const map = new Map<string, unknown>();
    const store = {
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

  interface WebSealOutcome {
    sessionRow: string | null;
    sessionRead: unknown;
    overPersistent: unknown;
    persistentRowKept: boolean;
  }

  it("seals with the session key but never over a blob of the persistent key", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const web = memoryIdb();
    let result: WebSealOutcome | undefined;
    await new Promise<void>((resolve, reject) => {
      jest.isolateModules(() => {
        jest.doMock("@/lib/storage/device-key", () => require("@/lib/storage/device-key.web"));
        const key =
          require("@/lib/storage/device-key.web") as typeof import("@/lib/storage/device-key.web");
        const seal = require("./device-seal") as typeof import("./device-seal");
        const store = require("./store") as typeof import("./store");
        const storage = (
          require("@react-native-async-storage/async-storage") as {
            default: { getItem(k: string): Promise<string | null> };
          }
        ).default;
        key.configureWebDeviceKeyStore(web);
        seal.configureDeviceSeal({ enabled: true });
        (async () => {
          // Private browsing from the start: the session key seals (twice: the
          // second write opens the first blob before replacing it).
          web.broken = true;
          await store.writeJSON(DB_KEYS.fastingDayClaims, { a: "2026-02-18" });
          await store.writeJSON(DB_KEYS.fastingDayClaims, { b: "2026-02-18" });
          const sessionRow = await storage.getItem(DB_KEYS.fastingDayClaims);
          const sessionRead = await store.readJSON(DB_KEYS.fastingDayClaims, {});

          // A blob of the persistent key, then a reload without IndexedDB.
          web.broken = false;
          key.resetDeviceKeyCache();
          await store.writeJSON(KHUSHU, { a: { note: "private reflection" } });
          const persistentRow = await storage.getItem(KHUSHU);
          web.broken = true;
          key.resetDeviceKeyCache();
          const overPersistent = await store.writeJSON(KHUSHU, { b: { note: "overwrite" } }).then(
            () => "written",
            (error: unknown) => error,
          );
          result = {
            sessionRow,
            sessionRead,
            overPersistent,
            persistentRowKept: persistentRow === (await storage.getItem(KHUSHU)),
          };
        })().then(resolve, reject);
      });
    });
    const outcome = defined(result, "web seal outcome");
    expect(outcome.sessionRow).toContain(DEVICE_SEAL_PROPERTY);
    expect(outcome.sessionRow).not.toContain("2026-02-18");
    expect(outcome.sessionRead).toEqual({ b: "2026-02-18" });
    // The isolated registry has its own error class: compare by name.
    expect(outcome.overPersistent).toMatchObject({ name: "DeviceKeyUnavailableError" });
    expect(outcome.persistentRowKept).toBe(true);
    expect(warn).toHaveBeenCalled();
  });
});
