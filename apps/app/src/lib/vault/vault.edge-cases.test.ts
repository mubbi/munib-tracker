import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import {
  mockGetSecureItem,
  mockSecureStore,
  resetSafeSecureStoreMock,
} from "@/test-support/mocks/safe-secure-store";
import {
  OTHER_PASSPHRASE,
  resetVaultTestState,
  switchToFreshDevice,
  TEST_PASSPHRASE,
  tamperBase64,
} from "@/test-support/mocks/vault";
import {
  resetVaultFileStoreMock,
  vaultFileStoreContents,
} from "@/test-support/mocks/vault-file-store";

import { VAULT_DEK_SECURE_KEY, vaultCrypto } from "./crypto.native";
import { liveItems, putItem, type VaultDoc } from "./doc-merge";
import { isVaultError } from "./errors";
import { createKeyring } from "./keyring";
import { readVaultSyncState, stashVaultRecord } from "./sync-state";
import type { VaultEnvelope, VaultKeyring } from "./types";
import {
  changeVaultPassphrase,
  deleteVaultFile,
  deleteVaultKey,
  disableVaultSync,
  forgetVaultKeyCache,
  getVaultBackend,
  getVaultStatus,
  mergeDocEnvelopes,
  onVaultChange,
  processVaultInbox,
  putVaultFile,
  readVaultFile,
  regenerateVaultRecoveryCode,
  resumeVaultSync,
  retryVaultKeyAccess,
  setUpVaultSync,
  unlockVault,
  type VaultChange,
  vault,
  verifyVaultPassphrase,
} from "./vault";
import { VAULT_MAX_FILE_BYTES } from "./vault-files";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
jest.mock(
  "@/lib/vault/vault-file-store",
  () => require("@/test-support/mocks/vault-file-store").vaultFileStoreMock,
);

type Entry = { amount: number; note: string };
const T0 = "2026-11-20T10:00:00.000Z";
const T1 = "2026-11-21T10:00:00.000Z";
const T2 = "2026-11-22T10:00:00.000Z";
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const keychainLocked = () => new Error("User interaction is not allowed.");

function docWith(...entries: [string, Entry, string][]): VaultDoc<Entry> {
  return entries.reduce<VaultDoc<Entry>>((doc, [id, value, at]) => putItem(doc, id, value, at), {
    v: 1,
    items: {},
  });
}

async function expectVaultError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(isVaultError(error)).toBe(true);
  expect((error as { code: string }).code).toBe(code);
}

async function storedDebts(): Promise<VaultEnvelope | null> {
  return readJSON<VaultEnvelope | null>(DB_KEYS.vaultDebts, null);
}

async function localKeyring(): Promise<VaultKeyring> {
  return (await readJSON<VaultKeyring | null>(DB_KEYS.vaultKeyring, null)) as VaultKeyring;
}

/** A keyring for a key this device has never held. */
async function foreignKeyring(createdAt: string): Promise<VaultKeyring> {
  const dek = vaultCrypto.randomBytes(32);
  return (await createKeyring(vaultCrypto, dek, TEST_PASSPHRASE, createdAt)).keyring;
}

function recordChanges(): { changes: VaultChange[]; off: () => void } {
  const changes: VaultChange[] = [];
  const off = onVaultChange((change) => changes.push(change));
  return { changes, off };
}

beforeEach(async () => {
  await resetVaultTestState();
  resetVaultFileStoreMock();
});
afterEach(() => jest.restoreAllMocks());

describe("key custody", () => {
  it("exposes this platform's crypto backend", () => {
    expect(getVaultBackend()).toBe(vaultCrypto);
  });

  it("reports a broken key store as unavailable without a lock reason", async () => {
    mockGetSecureItem.mockRejectedValueOnce(new Error("keystore exploded"));
    expect(await getVaultStatus()).toMatchObject({ state: "unavailable", lockReason: null });
  });

  it("retries the key store only when no key is cached", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const { changes, off } = recordChanges();

    retryVaultKeyAccess();
    expect(changes).toEqual([]);

    forgetVaultKeyCache();
    retryVaultKeyAccess();
    off();
    expect(changes).toEqual(
      expect.arrayContaining(["status", "debts", "muhasabah", "relatives", "wasiyyah"]),
    );
  });

  it("keeps notifying other listeners when one throws", async () => {
    const offBad = onVaultChange(() => {
      throw new Error("bad listener");
    });
    const { changes, off } = recordChanges();
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    offBad();
    off();
    expect(changes).toEqual(["debts"]);
  });

  it("deletes the key even when none was cached", async () => {
    const { changes, off } = recordChanges();
    await deleteVaultKey();
    off();
    expect(changes).toContain("status");
    expect(mockSecureStore.has(VAULT_DEK_SECURE_KEY)).toBe(false);
  });
});

describe("status: another device's vault", () => {
  it("does not offer a pulled copy of this device's own keyring", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await stashVaultRecord("vault_keyring", await localKeyring(), T0);
    expect((await getVaultStatus()).syncAvailableFromOtherDevice).toBe(false);
  });

  it("does not offer a pulled keyring the device already has locally", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await stashVaultRecord("vault_keyring", await localKeyring(), T0);
    switchToFreshDevice();
    expect(await getVaultStatus()).toMatchObject({
      state: "locked",
      canUnlock: true,
      syncAvailableFromOtherDevice: false,
    });
  });
});

describe("documents", () => {
  it("does not re-encrypt when an update changes nothing", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const before = await storedDebts();
    const result = await vault.update<Entry>("debts", (doc) => doc);
    expect(liveItems(result).map((i) => i.id)).toEqual(["a"]);
    expect(await storedDebts()).toEqual(before);
  });
});

describe("mergeDocEnvelopes", () => {
  it("never wipes local data for a cleared remote", async () => {
    await expect(mergeDocEnvelopes("debts", { local: true }, null, T1)).resolves.toEqual({
      kind: "merged",
      value: { local: true },
    });
  });

  it("parks the remote when this device has no key", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const remote = await storedDebts();
    switchToFreshDevice();
    await expect(mergeDocEnvelopes("debts", null, remote, T1)).resolves.toEqual({
      kind: "unreadable-remote",
      value: null,
    });
  });

  it("parks a remote that is not an envelope", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const local = await storedDebts();
    await expect(mergeDocEnvelopes("debts", local, { junk: true }, T1)).resolves.toEqual({
      kind: "unreadable-remote",
      value: local,
    });
  });

  it("takes a readable remote when there is no local copy", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const remote = await storedDebts();
    await expect(mergeDocEnvelopes("debts", null, remote, T1)).resolves.toEqual({
      kind: "merged",
      value: remote,
    });
  });

  it("heals a damaged local copy with the readable remote", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const remote = (await storedDebts()) as VaultEnvelope;
    const damaged = { ...remote, ct: tamperBase64(remote.ct) };
    await expect(mergeDocEnvelopes("debts", damaged, remote, T1)).resolves.toEqual({
      kind: "merged",
      value: remote,
    });
  });

  it("keeps the local envelope when it already contains the remote", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const remote = await storedDebts();
    await vault.update<Entry>(
      "debts",
      (doc) => putItem(doc, "b", { amount: 2, note: "m" }, T1),
      T1,
    );
    const local = await storedDebts();
    await expect(mergeDocEnvelopes("debts", local, remote, T2)).resolves.toEqual({
      kind: "merged",
      value: local,
    });
  });

  it("keeps local and holds the remote when the union is over the sync cap", async () => {
    const big = "x".repeat(110 * 1024);
    await vault.write("debts", docWith(["a", { amount: 1, note: big }, T0]), T0);
    const remote = await storedDebts();
    await vault.write("debts", docWith(["b", { amount: 2, note: big }, T1]), T1);
    const local = await storedDebts();
    await expect(mergeDocEnvelopes("debts", local, remote, T2)).resolves.toEqual({
      kind: "too-large",
      value: local,
    });
  });

  it("rethrows any other failure while re-encrypting the union", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const remote = await storedDebts();
    await vault.write("debts", docWith(["b", { amount: 2, note: "m" }, T1]), T1);
    const local = await storedDebts();
    jest.spyOn(vaultCrypto, "aesGcmEncrypt").mockRejectedValueOnce(new Error("hardware"));
    await expect(mergeDocEnvelopes("debts", local, remote, T2)).rejects.toThrow("hardware");
  });
});

describe("setUpVaultSync guards", () => {
  it("stamps the keyring with the current time by default", async () => {
    await setUpVaultSync(TEST_PASSPHRASE);
    expect((await localKeyring()).createdAt).toMatch(ISO_RE);
  });

  it("refuses while the vault is locked", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    switchToFreshDevice();
    await expectVaultError(setUpVaultSync(TEST_PASSPHRASE, T1), "vault-locked");
  });

  it("refuses while key storage is unavailable", async () => {
    mockGetSecureItem.mockRejectedValueOnce(keychainLocked());
    await expectVaultError(setUpVaultSync(TEST_PASSPHRASE, T1), "vault-unavailable");
  });

  it("refuses when another device already synced a vault", async () => {
    await stashVaultRecord("vault_keyring", await foreignKeyring(T0), T0);
    await expectVaultError(setUpVaultSync(TEST_PASSPHRASE, T1), "vault-key-mismatch");
  });
});

describe("resumeVaultSync / disableVaultSync", () => {
  it("needs a local keyring", async () => {
    await expectVaultError(resumeVaultSync(), "vault-no-keyring");
  });

  it("needs this device's key", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    switchToFreshDevice();
    await expectVaultError(resumeVaultSync(), "vault-locked");
  });

  it("refuses a keyring for another key", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await writeJSON(DB_KEYS.vaultKeyring, await foreignKeyring(T0));
    await expectVaultError(resumeVaultSync(), "vault-key-mismatch");
  });

  it("refuses when an older vault from another device was pulled", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T1);
    await disableVaultSync();
    await stashVaultRecord("vault_keyring", await foreignKeyring(T0), T0);
    await expectVaultError(resumeVaultSync(), "vault-key-mismatch");
  });

  it("turns sync back on and applies parked records", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await disableVaultSync();
    expect((await readVaultSyncState()).enabled).toBe(false);

    // A newer vault from another device loses to ours and is dropped from the inbox.
    await stashVaultRecord("vault_keyring", await foreignKeyring(T2), T2);
    const { changes, off } = recordChanges();
    await resumeVaultSync();
    off();

    expect(await readVaultSyncState()).toEqual({ enabled: true, inbox: {} });
    expect(changes).toContain("status");
  });
});

describe("unlockVault edge cases", () => {
  it("needs a keyring", async () => {
    await expectVaultError(unlockVault({ passphrase: TEST_PASSPHRASE }), "vault-no-keyring");
  });

  it("merges a local and a pulled copy of the same keyring", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await stashVaultRecord("vault_keyring", await localKeyring(), T0);
    switchToFreshDevice();

    await unlockVault({ passphrase: TEST_PASSPHRASE });
    expect(liveItems(await vault.read<Entry>("debts")).map((i) => i.id)).toEqual(["a"]);
  });

  it("leaves documents alone when the device already holds the key", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    const before = await storedDebts();
    await unlockVault({ passphrase: TEST_PASSPHRASE });
    expect(await storedDebts()).toEqual(before);
  });

  it("fails as transient when the key store is locked while adopting the key", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    forgetVaultKeyCache();
    mockGetSecureItem.mockRejectedValueOnce(keychainLocked());
    await expectVaultError(unlockVault({ passphrase: TEST_PASSPHRASE }), "vault-key-unavailable");
  });

  it("adopts the key when the previous one can't be read at all", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    forgetVaultKeyCache();
    mockGetSecureItem.mockRejectedValueOnce(new Error("keystore exploded"));
    await unlockVault({ passphrase: TEST_PASSPHRASE });
    expect(liveItems(await vault.read<Entry>("debts")).map((i) => i.id)).toEqual(["a"]);
  });
});

describe("processVaultInbox", () => {
  it("does nothing with an empty inbox", async () => {
    const { changes, off } = recordChanges();
    await processVaultInbox(T1);
    off();
    expect(changes).toEqual([]);
  });

  it("keeps a pulled keyring parked while this device has no key", async () => {
    const keyring = await foreignKeyring(T0);
    await stashVaultRecord("vault_keyring", keyring, T0);
    await processVaultInbox(T1);
    expect((await readVaultSyncState()).inbox.vault_keyring?.value).toEqual(keyring);
    expect(await readJSON(DB_KEYS.vaultKeyring, null)).toBeNull();
  });

  it("drops a pulled keyring the local one already supersedes", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    const older = await localKeyring();
    await changeVaultPassphrase(OTHER_PASSPHRASE, T1);
    resetSafeSecureStoreMock();
    forgetVaultKeyCache();

    await stashVaultRecord("vault_keyring", older, T0);
    await processVaultInbox(T2);
    expect((await readVaultSyncState()).inbox.vault_keyring).toBeUndefined();
  });

  it("only retries the requested entity", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const debts = await storedDebts();
    await stashVaultRecord("vault_keyring", await foreignKeyring(T0), T0);
    await stashVaultRecord("vault_debts", debts, T0);

    await processVaultInbox(T1, "vault_debts");
    const { inbox } = await readVaultSyncState();
    expect(inbox.vault_debts).toBeUndefined();
    expect(inbox.vault_keyring).toBeDefined();
  });

  it("keeps a parked record that a newer pull replaced mid-merge", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    const older = await storedDebts();
    await vault.write("debts", docWith(["b", { amount: 2, note: "m" }, T1]), T1);
    const newer = await storedDebts();
    await stashVaultRecord("vault_debts", older, T0);

    const decrypt = vaultCrypto.aesGcmDecrypt.bind(vaultCrypto);
    let raced = false;
    jest.spyOn(vaultCrypto, "aesGcmDecrypt").mockImplementation(async (...args) => {
      if (!raced) {
        raced = true;
        await stashVaultRecord("vault_debts", newer, T2);
      }
      return decrypt(...args);
    });

    await processVaultInbox(T2);
    expect((await readVaultSyncState()).inbox.vault_debts).toEqual({ value: newer, updatedAt: T2 });
  });
});

describe("passphrase and recovery management", () => {
  it("requires a keyring to verify the passphrase", async () => {
    await expectVaultError(verifyVaultPassphrase(TEST_PASSPHRASE), "vault-no-keyring");
  });

  it("answers false for a wrong passphrase", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await expect(verifyVaultPassphrase(OTHER_PASSPHRASE)).resolves.toBe(false);
  });

  it("rethrows failures other than a wrong passphrase", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    jest.spyOn(vaultCrypto, "scrypt").mockRejectedValueOnce(new Error("out of memory"));
    await expect(verifyVaultPassphrase(TEST_PASSPHRASE)).rejects.toThrow("out of memory");
  });

  it("requires a keyring to change the passphrase or regenerate the code", async () => {
    await vault.write("debts", docWith(["a", { amount: 1, note: "n" }, T0]), T0);
    await expectVaultError(changeVaultPassphrase(OTHER_PASSPHRASE, T1), "vault-no-keyring");
    await expectVaultError(regenerateVaultRecoveryCode(T1), "vault-no-keyring");
  });

  it("stamps passphrase and recovery changes with the current time by default", async () => {
    await setUpVaultSync(TEST_PASSPHRASE, T0);
    await changeVaultPassphrase(OTHER_PASSPHRASE);
    const { recoveryWords } = await regenerateVaultRecoveryCode();
    const keyring = await localKeyring();
    expect(keyring.passphrase.updatedAt).toMatch(ISO_RE);
    expect(keyring.passphrase.updatedAt).not.toBe(T0);
    expect(keyring.recovery.updatedAt).toMatch(ISO_RE);
    expect(keyring.recovery.updatedAt).not.toBe(T0);
    expect(recoveryWords).toHaveLength(24);
  });
});

describe("device-only files", () => {
  it("seals, reads back and deletes a file", async () => {
    const photo = Uint8Array.from([1, 2, 3, 4]);
    await putVaultFile("photo-1", photo);
    const sealed = vaultFileStoreContents().get("photo-1");
    expect(sealed).toBeDefined();
    expect(sealed).not.toEqual(photo);

    await expect(readVaultFile("photo-1")).resolves.toEqual(photo);
    await deleteVaultFile("photo-1");
    await expect(readVaultFile("photo-1")).resolves.toBeNull();
  });

  it("refuses a file over the size cap", async () => {
    await expectVaultError(
      putVaultFile("big", new Uint8Array(VAULT_MAX_FILE_BYTES + 1)),
      "vault-too-large",
    );
    expect(vaultFileStoreContents().size).toBe(0);
  });
});
