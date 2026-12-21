import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS, monthShardKey, prayerLogKey } from "@/db/keys";
import { __resetMonthShardsForTests, migrateHistoryToMonthShards } from "@/db/month-shards";
import { PrayerRepository } from "@/db/repositories/prayer-repository";
import { PreferencesRepository } from "@/db/repositories/preferences-repository";
import {
  EXCUSED_ACTIVE_ID,
  excusedDayId,
  type KhushuItem,
  reconcilePrivateMirrors,
} from "@/lib/private-sync";
import {
  configureDeviceKeyStore,
  type DeviceKeySecretStore,
  DeviceKeyUnavailableError,
  resetDeviceKeyCache,
} from "@/lib/storage/device-key";
import { getLiveItem } from "@/lib/vault/doc-merge";
import { readLocalKeyring, setUpVaultSync, unlockVault, vault } from "@/lib/vault/vault";
import {
  resetVaultTestState,
  switchToFreshDevice,
  TEST_PASSPHRASE,
} from "@/test-support/mocks/vault";

import {
  configureDeviceSeal,
  DEVICE_SEAL_PROPERTY,
  DEVICE_SEALED_KEYS,
  sealPrivateStoresAtRest,
} from "./device-seal";
import { initDatabase } from "./index";
import { readJSON, removeKey, updateJSON, writeJSON } from "./store";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

/**
 * D53 / D46 (2026-11-30): the private stores are sealed at rest with a
 * device-only key, so an OS backup carries them only as ciphertext.
 */

const T0 = "2026-11-20T00:00:00.000Z";
const T1 = "2026-11-21T00:00:00.000Z";
const T2 = "2026-11-22T00:00:00.000Z";

/** A device's keychain: an in-memory key store that can be "locked". */
function memoryKeyStore() {
  let value: string | null = null;
  let locked = false;
  const store: DeviceKeySecretStore = {
    get: jest.fn(async () => {
      if (locked) throw new DeviceKeyUnavailableError();
      return value;
    }),
    set: jest.fn(async (next: string) => {
      if (locked) throw new DeviceKeyUnavailableError();
      value = next;
    }),
  };
  return {
    store,
    lock: () => {
      locked = true;
    },
    unlock: () => {
      locked = false;
    },
    peek: () => value,
  };
}

let device = memoryKeyStore();

/** This device again after a relaunch: same keychain, nothing cached. */
function relaunch(): void {
  resetDeviceKeyCache();
}

/** The OS backup restored onto another phone: same AsyncStorage, an empty keychain. */
function restoreOntoNewPhone(): void {
  device = memoryKeyStore();
  configureDeviceKeyStore(device.store);
  configureDeviceSeal({ enabled: true });
  switchToFreshDevice();
}

async function raw(key: string): Promise<string | null> {
  return AsyncStorage.getItem(key);
}

const SECRETS = ["hayd", "nifas", "private reflection", "2026-02-18"];

function expectNoSecrets(value: string | null): void {
  for (const secret of SECRETS) expect(value ?? "").not.toContain(secret);
}

const ENTRY = {
  id: "k1",
  date: "2026-11-19",
  prayerId: "fajr" as const,
  rating: 4,
  note: "private reflection",
  createdAt: T0,
  updatedAt: T0,
};

const LOG = {
  id: "p",
  prayerId: "fajr" as const,
  date: "2026-11-19",
  status: "pending" as const,
  isExcused: true,
  excusedReason: "nifas" as const,
  updatedAt: T0,
  source: "manual" as const,
};

const CLAIM = { date: "2026-02-18", op: "op-1", at: T0 };

beforeEach(async () => {
  await resetVaultTestState();
  device = memoryKeyStore();
  configureDeviceKeyStore(device.store);
  configureDeviceSeal({ enabled: true });
});

afterAll(() => {
  configureDeviceSeal({ enabled: false });
});

describe("sealed at rest", () => {
  it("covers the D46 private stores and the local vault material", () => {
    expect([...DEVICE_SEALED_KEYS].sort()).toEqual(
      [
        DB_KEYS.userPreferences,
        DB_KEYS.prayerLogs,
        DB_KEYS.khushuJournal,
        DB_KEYS.fastingDayClaims,
        DB_KEYS.vaultKeyring,
        DB_KEYS.vaultMirrorBase,
        DB_KEYS.vaultSyncState,
      ].sort(),
    );
  });

  it("stores a whole private value as ciphertext and reads it back", async () => {
    await writeJSON(DB_KEYS.khushuJournal, { "2026-11-19:fajr": ENTRY });

    const stored = await raw(DB_KEYS.khushuJournal);
    expectNoSecrets(stored);
    expect(Object.keys(JSON.parse(stored ?? "{}"))).toEqual([DEVICE_SEAL_PROPERTY]);
    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({
      "2026-11-19:fajr": ENTRY,
    });
    // A fresh IV per write: the same value never gives the same ciphertext.
    await writeJSON(DB_KEYS.khushuJournal, { "2026-11-19:fajr": ENTRY });
    expect(await raw(DB_KEYS.khushuJournal)).not.toBe(stored);
  });

  it("keeps worship data plaintext and seals only the private fields", async () => {
    await PreferencesRepository.update({ activeExcusedReason: "hayd", updatedAt: T0 });
    await PrayerRepository.upsertLog(LOG);
    await PrayerRepository.upsertLog({
      ...LOG,
      id: "d",
      prayerId: "dhuhr",
      isExcused: false,
      excusedReason: undefined,
      status: "completed",
    });

    const prefs = JSON.parse((await raw(DB_KEYS.userPreferences)) ?? "{}");
    expect(prefs.activeExcusedReason).toBeUndefined();
    expect(prefs[DEVICE_SEAL_PROPERTY]).toBeDefined();
    expect(prefs.updatedAt).toBe(T0);
    // Prayer logs live one row per month; each row is sealed on its own.
    expect(await raw(DB_KEYS.prayerLogs)).toBeNull();
    const logs = JSON.parse((await raw(monthShardKey(DB_KEYS.prayerLogs, LOG.date))) ?? "{}");
    expect(logs[DEVICE_SEAL_PROPERTY]).toBeDefined();
    expectNoSecrets(JSON.stringify(logs));
    const plainLogs = Object.values(logs).filter((log) => (log as { id?: string }).id);
    expect(plainLogs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "p", isExcused: true, status: "pending" }),
        expect.objectContaining({ id: "d", status: "completed" }),
      ]),
    );

    await expect(PreferencesRepository.get()).resolves.toMatchObject({
      activeExcusedReason: "hayd",
    });
    await expect(PrayerRepository.getLog("fajr", "2026-11-19")).resolves.toMatchObject({
      excusedReason: "nifas",
    });
    await expect(PrayerRepository.getLog("dhuhr", "2026-11-19")).resolves.not.toHaveProperty(
      "excusedReason",
    );
  });

  it("writes no blob (and creates no key) while nothing private is stored", async () => {
    await PreferencesRepository.update({ updatedAt: T0 });
    expect(JSON.parse((await raw(DB_KEYS.userPreferences)) ?? "{}")).not.toHaveProperty(
      DEVICE_SEAL_PROPERTY,
    );
    expect(device.peek()).toBeNull();
  });

  it("drops the private field when the writer clears it", async () => {
    await PreferencesRepository.update({ activeExcusedReason: "hayd", updatedAt: T0 });
    await PreferencesRepository.patchLocal({ activeExcusedReason: undefined });
    expect(JSON.parse((await raw(DB_KEYS.userPreferences)) ?? "{}")).not.toHaveProperty(
      DEVICE_SEAL_PROPERTY,
    );
    await expect(PreferencesRepository.get()).resolves.not.toHaveProperty("activeExcusedReason");
  });

  it("binds a blob to its key: copied under another key it doesn't open", async () => {
    await writeJSON(DB_KEYS.khushuJournal, { a: ENTRY });
    await AsyncStorage.setItem(DB_KEYS.fastingDayClaims, (await raw(DB_KEYS.khushuJournal)) ?? "");
    await expect(readJSON(DB_KEYS.fastingDayClaims, { empty: true })).resolves.toEqual({
      empty: true,
    });
  });

  it("lands writes in call order and removes after a queued write", async () => {
    const first = writeJSON(DB_KEYS.khushuJournal, { a: ENTRY });
    const second = writeJSON(DB_KEYS.khushuJournal, { b: ENTRY });
    await Promise.all([first, second]);
    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({ b: ENTRY });

    const write = writeJSON(DB_KEYS.khushuJournal, { c: ENTRY });
    const remove = removeKey(DB_KEYS.khushuJournal);
    await Promise.all([write, remove]);
    expect(await raw(DB_KEYS.khushuJournal)).toBeNull();
  });

  it("leaves keys that aren't private untouched", async () => {
    await writeJSON(DB_KEYS.zikrProgress, { note: "private reflection" });
    expect(await raw(DB_KEYS.zikrProgress)).toBe(JSON.stringify({ note: "private reflection" }));
  });

  it("writes plaintext when sealing is off (web)", async () => {
    configureDeviceSeal({ enabled: false });
    await writeJSON(DB_KEYS.khushuJournal, { a: ENTRY });
    expect(await raw(DB_KEYS.khushuJournal)).toBe(JSON.stringify({ a: ENTRY }));
    await expect(sealPrivateStoresAtRest()).resolves.toEqual({ outcomes: {}, discarded: [] });
  });
});

describe("restore onto a new phone (no device key)", () => {
  async function writeEverything(): Promise<void> {
    await PreferencesRepository.update({ activeExcusedReason: "hayd", updatedAt: T0 });
    await PrayerRepository.upsertLog(LOG);
    await writeJSON(DB_KEYS.khushuJournal, { "2026-11-19:fajr": ENTRY });
    await writeJSON(DB_KEYS.fastingDayClaims, { "2026-02-18|op-1": CLAIM });
  }

  it("reads the private stores as empty without an error and keeps the worship data", async () => {
    await writeEverything();
    restoreOntoNewPhone();

    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({});
    await expect(readJSON(DB_KEYS.fastingDayClaims, {})).resolves.toEqual({});
    const prefs = await PreferencesRepository.get();
    expect(prefs.activeExcusedReason).toBeUndefined();
    expect(prefs.updatedAt).toBe(T0);
    const log = await PrayerRepository.getLog("fajr", "2026-11-19");
    expect(log).toMatchObject({ isExcused: true, status: "pending" });
    expect(log).not.toHaveProperty("excusedReason");
    // Reading never creates a key.
    expect(device.peek()).toBeNull();
  });

  it("discards the unreadable blobs at start-up and asks sync for one full pull", async () => {
    await writeEverything();
    await writeJSON(DB_KEYS.syncMetadata, { accountId: "u1", lastSyncedAt: T1, pullVersion: 2 });
    restoreOntoNewPhone();

    // The only `initDatabase` call in this file (it runs once per app session).
    await initDatabase();

    expect(await raw(DB_KEYS.khushuJournal)).toBeNull();
    expect(await raw(DB_KEYS.fastingDayClaims)).toBeNull();
    const prefs = JSON.parse((await raw(DB_KEYS.userPreferences)) ?? "{}");
    expect(prefs).not.toHaveProperty(DEVICE_SEAL_PROPERTY);
    expect(prefs.updatedAt).toBe(T0);
    expect(JSON.parse((await raw(DB_KEYS.prayerLogs)) ?? "{}")).not.toHaveProperty(
      DEVICE_SEAL_PROPERTY,
    );
    // The cursor stays (no reset is re-applied); only the pull version goes.
    await expect(readJSON(DB_KEYS.syncMetadata, {})).resolves.toEqual({
      accountId: "u1",
      lastSyncedAt: T1,
    });

    // The new phone seals with its own key from here on.
    await writeJSON(DB_KEYS.khushuJournal, { b: ENTRY });
    expect(device.peek()).not.toBeNull();
    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({ b: ENTRY });
  });

  it("leaves the sync cursor alone when nothing was discarded", async () => {
    await writeEverything();
    await writeJSON(DB_KEYS.syncMetadata, { accountId: "u1", lastSyncedAt: T1, pullVersion: 2 });
    relaunch();
    await expect(sealPrivateStoresAtRest()).resolves.toMatchObject({ discarded: [] });
    await expect(readJSON(DB_KEYS.syncMetadata, {})).resolves.toMatchObject({ pullVersion: 2 });
  });
});

describe("key store can't be read right now (locked keychain)", () => {
  it("never reads a whole store as empty, and discards nothing", async () => {
    await writeJSON(DB_KEYS.khushuJournal, { a: ENTRY });
    const sealed = await raw(DB_KEYS.khushuJournal);
    relaunch();
    device.lock();

    await expect(readJSON(DB_KEYS.khushuJournal, {})).rejects.toBeInstanceOf(
      DeviceKeyUnavailableError,
    );
    await expect(sealPrivateStoresAtRest()).resolves.toMatchObject({
      outcomes: { [DB_KEYS.khushuJournal]: "unavailable" },
      discarded: [],
    });
    expect(await raw(DB_KEYS.khushuJournal)).toBe(sealed);
    // Writing private data fails instead of storing plaintext or a second key.
    await expect(writeJSON(DB_KEYS.khushuJournal, { b: ENTRY })).rejects.toBeInstanceOf(
      DeviceKeyUnavailableError,
    );
    expect(await raw(DB_KEYS.khushuJournal)).toBe(sealed);

    device.unlock();
    relaunch();
    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({ a: ENTRY });
  });

  it("keeps field stores usable and carries the sealed fields over a write", async () => {
    await PreferencesRepository.update({ activeExcusedReason: "hayd", updatedAt: T0 });
    relaunch();
    device.lock();

    const prefs = await PreferencesRepository.get();
    expect(prefs.activeExcusedReason).toBeUndefined();
    await PreferencesRepository.update({ updatedAt: T1 });

    device.unlock();
    relaunch();
    await expect(PreferencesRepository.get()).resolves.toMatchObject({
      activeExcusedReason: "hayd",
      updatedAt: T1,
    });
  });
});

describe("migration from plaintext (first launch of this version)", () => {
  async function seedPlaintext(): Promise<Record<string, string>> {
    const seeded: Record<string, string> = {
      [DB_KEYS.userPreferences]: JSON.stringify({ activeExcusedReason: "hayd", updatedAt: T0 }),
      [DB_KEYS.prayerLogs]: JSON.stringify({ "fajr:2026-11-19": LOG }),
      [DB_KEYS.khushuJournal]: JSON.stringify({ "2026-11-19:fajr": ENTRY }),
      [DB_KEYS.fastingDayClaims]: JSON.stringify({ "2026-02-18|op-1": CLAIM }),
      [DB_KEYS.vaultMirrorBase]: JSON.stringify({ khushu: { k: "private reflection" } }),
    };
    for (const [key, value] of Object.entries(seeded)) await AsyncStorage.setItem(key, value);
    return seeded;
  }

  async function expectReadable(seeded: Record<string, string>): Promise<void> {
    for (const [key, value] of Object.entries(seeded)) {
      await expect(readJSON(key, null)).resolves.toEqual(JSON.parse(value));
    }
  }

  it("seals every plaintext private value in place and is idempotent", async () => {
    const seeded = await seedPlaintext();

    const first = await sealPrivateStoresAtRest();
    for (const key of Object.keys(seeded)) {
      expect(first.outcomes[key]).toBe("sealed");
      expectNoSecrets(await raw(key));
    }
    expect(first.discarded).toEqual([]);
    await expectReadable(seeded);

    const sealed = await Promise.all(Object.keys(seeded).map(raw));
    relaunch();
    const second = await sealPrivateStoresAtRest();
    for (const key of Object.keys(seeded)) expect(second.outcomes[key]).toBe("unchanged");
    await expect(Promise.all(Object.keys(seeded).map(raw))).resolves.toEqual(sealed);
    await expectReadable(seeded);
  });

  it("survives a crash mid-migration: the plaintext stays readable and the next launch finishes", async () => {
    const seeded = await seedPlaintext();
    const setItem = AsyncStorage.setItem as jest.Mock;
    const realSetItem = setItem.getMockImplementation();
    let writes = 0;
    // The process dies on the third row write: two keys are sealed, the rest never written.
    setItem.mockImplementation(async (...args: unknown[]) => {
      writes += 1;
      if (writes >= 3) throw new Error("process killed");
      return realSetItem?.(...args);
    });

    const crashed = await sealPrivateStoresAtRest();
    setItem.mockImplementation(realSetItem);
    expect(Object.values(crashed.outcomes).filter((outcome) => outcome === "sealed")).toHaveLength(
      2,
    );
    expect(Object.values(crashed.outcomes)).toContain("failed");
    expect(crashed.discarded).toEqual([]);
    // Half-sealed, half-plaintext: every value still reads back exactly.
    relaunch();
    await expectReadable(seeded);

    const next = await sealPrivateStoresAtRest();
    expect(next.discarded).toEqual([]);
    for (const key of Object.keys(seeded)) expectNoSecrets(await raw(key));
    await expectReadable(seeded);
  });

  it("survives a crash right after the key was created (the key persisted first)", async () => {
    const seeded = await seedPlaintext();
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error("process killed"));
    await sealPrivateStoresAtRest();
    const key = device.peek();
    expect(key).not.toBeNull();

    relaunch();
    await sealPrivateStoresAtRest();
    expect(device.peek()).toBe(key);
    await expectReadable(seeded);
  });

  it("leaves plaintext in place while the key store is unavailable", async () => {
    const seeded = await seedPlaintext();
    device.lock();
    const result = await sealPrivateStoresAtRest();
    expect(new Set(Object.values(result.outcomes))).toEqual(new Set(["unavailable", "unchanged"]));
    for (const [key, value] of Object.entries(seeded)) expect(await raw(key)).toBe(value);
  });
});

describe("D46 mirrors + vault sync with the stores sealed", () => {
  it("round-trips the excused period, khushu journal and fasting days through the vault", async () => {
    await PreferencesRepository.update({ activeExcusedReason: "hayd", updatedAt: T0 });
    await PrayerRepository.upsertLog(LOG);
    await writeJSON(DB_KEYS.khushuJournal, { "2026-11-19:fajr": ENTRY });
    await writeJSON(DB_KEYS.fastingDayClaims, { "2026-02-18|op-1": CLAIM });
    await setUpVaultSync(TEST_PASSPHRASE, T0);

    await expect(reconcilePrivateMirrors(T1)).resolves.toEqual({ pushed: 4, applied: 0 });
    const excused = await vault.read("excused");
    expect(getLiveItem(excused, EXCUSED_ACTIVE_ID)).toMatchObject({ reason: "hayd" });
    expect(getLiveItem(excused, excusedDayId("2026-11-19"))).toMatchObject({ reason: "nifas" });
    expect(getLiveItem<KhushuItem>(await vault.read("khushu"), "2026-11-19:fajr")?.entry).toEqual(
      ENTRY,
    );
    expect(getLiveItem(await vault.read("fastingdebt"), "2026-02-18|op-1")).toMatchObject(CLAIM);

    // Nothing private is readable at rest — including the keyring and mirror base.
    for (const key of DEVICE_SEALED_KEYS) expectNoSecrets(await raw(key));
    for (const key of [DB_KEYS.vaultKeyring, DB_KEYS.vaultMirrorBase]) {
      expect(Object.keys(JSON.parse((await raw(key)) ?? "{}"))).toEqual([DEVICE_SEAL_PROPERTY]);
    }
    await expect(readLocalKeyring()).resolves.not.toBeNull();
    // A second pass agrees with the (sealed) base: no-op.
    await expect(reconcilePrivateMirrors(T2)).resolves.toEqual({ pushed: 0, applied: 0 });
  });

  it("restores a backup on a new phone through the vault after unlock", async () => {
    await PreferencesRepository.update({ activeExcusedReason: "hayd", updatedAt: T0 });
    await PrayerRepository.upsertLog(LOG);
    await writeJSON(DB_KEYS.khushuJournal, { "2026-11-19:fajr": ENTRY });
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await reconcilePrivateMirrors(T1);
    // What the server holds for this account (the keyring is pulled again after restore).
    const serverKeyring = await readLocalKeyring();

    restoreOntoNewPhone();
    await expect(sealPrivateStoresAtRest()).resolves.toMatchObject({
      discarded: expect.arrayContaining([DB_KEYS.vaultKeyring, DB_KEYS.vaultMirrorBase]),
    });
    await expect(readLocalKeyring()).resolves.toBeNull();
    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({});

    // The full pull brings the keyring back; the user unlocks with the passphrase.
    await updateJSON(DB_KEYS.vaultKeyring, null, () => serverKeyring);
    await unlockVault({ passphrase: TEST_PASSPHRASE });
    await reconcilePrivateMirrors(T2);

    await expect(PreferencesRepository.get()).resolves.toMatchObject({
      activeExcusedReason: "hayd",
    });
    await expect(PrayerRepository.getLog("fajr", "2026-11-19")).resolves.toMatchObject({
      excusedReason: "nifas",
    });
    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({
      "2026-11-19:fajr": ENTRY,
    });
    for (const key of DEVICE_SEALED_KEYS) expectNoSecrets(await raw(key));
  });
});

describe("month rows of the prayer logs", () => {
  const MONTH = monthShardKey(DB_KEYS.prayerLogs, LOG.date);

  beforeEach(() => {
    __resetMonthShardsForTests();
  });

  it("splits a sealed legacy history into sealed month rows, reasons intact", async () => {
    // An older build's single sealed row.
    await writeJSON(DB_KEYS.prayerLogs, { [prayerLogKey("fajr", LOG.date)]: LOG });
    expect(JSON.parse((await raw(DB_KEYS.prayerLogs)) ?? "{}")).toHaveProperty(
      DEVICE_SEAL_PROPERTY,
    );

    await migrateHistoryToMonthShards();

    expect(await raw(DB_KEYS.prayerLogs)).toBeNull();
    const row = await raw(MONTH);
    expectNoSecrets(row);
    expect(JSON.parse(row ?? "{}")).toHaveProperty(DEVICE_SEAL_PROPERTY);
    await expect(PrayerRepository.getLog("fajr", LOG.date)).resolves.toMatchObject({
      excusedReason: "nifas",
    });
  });

  it("leaves the sealed legacy row alone while the keychain is locked", async () => {
    await writeJSON(DB_KEYS.prayerLogs, { [prayerLogKey("fajr", LOG.date)]: LOG });
    const sealed = await raw(DB_KEYS.prayerLogs);
    relaunch();
    device.lock();

    await migrateHistoryToMonthShards();
    expect(await raw(DB_KEYS.prayerLogs)).toBe(sealed);
    expect(await raw(MONTH)).toBeNull();

    device.unlock();
    __resetMonthShardsForTests();
    await expect(PrayerRepository.getLog("fajr", LOG.date)).resolves.toMatchObject({
      excusedReason: "nifas",
    });
    expect(await raw(DB_KEYS.prayerLogs)).toBeNull();
  });

  it("the start-up pass seals a plaintext month row", async () => {
    await AsyncStorage.setItem(MONTH, JSON.stringify({ [prayerLogKey("fajr", LOG.date)]: LOG }));

    const { outcomes } = await sealPrivateStoresAtRest();

    expect(outcomes[MONTH]).toBe("sealed");
    expectNoSecrets(await raw(MONTH));
    await expect(PrayerRepository.getLog("fajr", LOG.date)).resolves.toMatchObject({
      excusedReason: "nifas",
    });
  });
});
