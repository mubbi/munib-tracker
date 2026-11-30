import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";

import {
  EMPTY_VAULT_SYNC_STATE,
  hasParkedVaultRecord,
  isVaultSyncEnabled,
  readVaultSyncState,
  releaseVaultRecord,
  stashVaultRecord,
  updateVaultSyncState,
} from "./sync-state";

const OLD = "2026-11-01T00:00:00.000Z";
const NEW = "2026-11-02T00:00:00.000Z";

async function seed(value: unknown): Promise<void> {
  await AsyncStorage.setItem(DB_KEYS.vaultSyncState, JSON.stringify(value));
}

describe("vault sync state", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it("defaults to disabled with an empty inbox", async () => {
    await expect(readVaultSyncState()).resolves.toEqual(EMPTY_VAULT_SYNC_STATE);
    await expect(isVaultSyncEnabled()).resolves.toBe(false);
  });

  it("normalises a malformed stored state", async () => {
    await seed({ enabled: "yes", inbox: "nope" });
    await expect(readVaultSyncState()).resolves.toEqual({ enabled: false, inbox: {} });
  });

  it("reads an enabled state with its inbox", async () => {
    const inbox = { vault_debts: { value: { v: 1 }, updatedAt: OLD } };
    await seed({ enabled: true, inbox });
    await expect(readVaultSyncState()).resolves.toEqual({ enabled: true, inbox });
    await expect(isVaultSyncEnabled()).resolves.toBe(true);
  });

  it("persists updates", async () => {
    const next = await updateVaultSyncState((state) => ({ ...state, enabled: true }));
    expect(next.enabled).toBe(true);
    await expect(isVaultSyncEnabled()).resolves.toBe(true);
  });

  describe("parking pulled records", () => {
    it("parks a record and reports it as parked", async () => {
      await stashVaultRecord("vault_debts", "cipher-1", OLD);
      await expect(hasParkedVaultRecord("vault_debts")).resolves.toBe(true);
      await expect(hasParkedVaultRecord("vault_khushu")).resolves.toBe(false);
    });

    it("replaces a parked record with a newer one", async () => {
      await stashVaultRecord("vault_debts", "cipher-1", OLD);
      const state = await stashVaultRecord("vault_debts", "cipher-2", NEW);
      expect(state.inbox.vault_debts).toEqual({ value: "cipher-2", updatedAt: NEW });
    });

    it("keeps the parked record when an older one arrives", async () => {
      await stashVaultRecord("vault_debts", "cipher-2", NEW);
      const state = await stashVaultRecord("vault_debts", "cipher-1", OLD);
      expect(state.inbox.vault_debts).toEqual({ value: "cipher-2", updatedAt: NEW });
    });

    it("releases a parked record superseded by a newer pull", async () => {
      await stashVaultRecord("vault_debts", "cipher-1", OLD);
      await expect(releaseVaultRecord("vault_debts", NEW)).resolves.toBe(true);
      await expect(hasParkedVaultRecord("vault_debts")).resolves.toBe(false);
    });

    it("keeps a parked record newer than the release point", async () => {
      await stashVaultRecord("vault_debts", "cipher-2", NEW);
      await expect(releaseVaultRecord("vault_debts", OLD)).resolves.toBe(false);
      await expect(hasParkedVaultRecord("vault_debts")).resolves.toBe(true);
    });

    it("releases nothing when no record is parked", async () => {
      await expect(releaseVaultRecord("vault_debts", NEW)).resolves.toBe(false);
    });
  });
});
