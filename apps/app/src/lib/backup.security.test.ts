import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { encryptBackup, readBackupText, unlockBackup } from "@/lib/backup";
import { decryptBackupEnvelope } from "@/lib/vault/backup-envelope";
import { VaultError } from "@/lib/vault/errors";
import { TEST_PASSPHRASE } from "@/test-support/mocks/vault";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
jest.mock("@/lib/vault/backup-envelope", () => {
  const actual = jest.requireActual("@/lib/vault/backup-envelope");
  return { ...actual, decryptBackupEnvelope: jest.fn(actual.decryptBackupEnvelope) };
});

const decrypt = jest.mocked(decryptBackupEnvelope);
const CURRENT = { "fajr::2026-11-30": { prayerId: "fajr", status: "completed" } };

/**
 * MOB-SEC-10: reading and unlocking a backup are side-effect free. Only
 * `applyBackup` writes, so every failure below must leave the device as it was.
 */
async function seedCurrent() {
  await writeJSON(DB_KEYS.prayerLogs, CURRENT);
  jest.mocked(AsyncStorage.setItem).mockClear();
  jest.mocked(AsyncStorage.removeItem).mockClear();
}

function expectNothingWritten() {
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
}

function envelopeOf(text: string) {
  const read = readBackupText(text);
  if (read.kind !== "encrypted") throw new Error(`expected an encrypted backup, got ${read.kind}`);
  return read.envelope;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  decrypt.mockClear();
});

describe("readBackupText writes nothing", () => {
  it.each([
    ["text that is not JSON", "not json {", "invalid_json"],
    ["a foreign JSON file", JSON.stringify({ hello: "world" }), "wrong_format"],
    [
      "a plaintext backup from a newer app",
      JSON.stringify({ app: "munib-tracker", version: 99, exportedAt: "x", data: {} }),
      "unsupported_version",
    ],
    [
      "an envelope from a newer app",
      JSON.stringify({ app: "munib-tracker", kind: "encrypted-backup", v: 2 }),
      "unsupported_version",
    ],
    [
      "a damaged envelope header",
      JSON.stringify({ app: "munib-tracker", kind: "encrypted-backup", v: 1, kdf: null }),
      "corrupt",
    ],
  ])("for %s", async (_label, text, error) => {
    await seedCurrent();

    expect(readBackupText(text)).toEqual({ kind: "parsed", result: { ok: false, error } });

    expectNothingWritten();
    expect(await readJSON(DB_KEYS.prayerLogs, null)).toEqual(CURRENT);
  });

  it("only reports the restorable keys of a plaintext backup (nothing applied yet)", async () => {
    await seedCurrent();
    const text = JSON.stringify({
      app: "munib-tracker",
      version: 1,
      exportedAt: "2026-11-30T08:00:00.000Z",
      data: { [DB_KEYS.prayerLogs]: {}, "attacker.arbitraryKey": { evil: true } },
    });

    const read = readBackupText(text);

    expect(read).toMatchObject({ kind: "parsed", result: { ok: true, entries: 1 } });
    expectNothingWritten();
  });

  it("hands an intact envelope back for a passphrase without decrypting it", async () => {
    const text = await encryptBackup(
      JSON.stringify({ app: "munib-tracker", version: 1, exportedAt: "x", data: {} }),
      TEST_PASSPHRASE,
    );
    await seedCurrent();

    expect(readBackupText(`\n  ${text}  \n`).kind).toBe("encrypted");
    expect(decrypt).not.toHaveBeenCalled();
    expectNothingWritten();
  });
});

describe("unlockBackup writes nothing on failure", () => {
  it("treats an envelope whose plaintext is not a backup as damaged", async () => {
    const text = await encryptBackup(JSON.stringify({ not: "a backup" }), TEST_PASSPHRASE);
    await seedCurrent();

    expect(await unlockBackup(envelopeOf(text), TEST_PASSPHRASE)).toEqual({
      ok: false,
      error: "corrupt",
    });
    expectNothingWritten();
    expect(await readJSON(DB_KEYS.prayerLogs, null)).toEqual(CURRENT);
  });

  it("treats an envelope nested inside an envelope as damaged", async () => {
    const inner = await encryptBackup(
      JSON.stringify({ app: "munib-tracker", version: 1, exportedAt: "x", data: {} }),
      TEST_PASSPHRASE,
    );
    const outer = await encryptBackup(inner, TEST_PASSPHRASE);
    await seedCurrent();

    expect(await unlockBackup(envelopeOf(outer), TEST_PASSPHRASE)).toEqual({
      ok: false,
      error: "corrupt",
    });
    expectNothingWritten();
  });

  it("does not turn an unexpected crypto failure into a passphrase or damage message", async () => {
    const text = await encryptBackup(
      JSON.stringify({ app: "munib-tracker", version: 1, exportedAt: "x", data: {} }),
      TEST_PASSPHRASE,
    );
    await seedCurrent();
    decrypt.mockRejectedValueOnce(new VaultError("vault-unavailable"));

    await expect(unlockBackup(envelopeOf(text), TEST_PASSPHRASE)).rejects.toMatchObject({
      code: "vault-unavailable",
    });
    expectNothingWritten();
  });

  it("rethrows a non-vault error as is", async () => {
    const text = await encryptBackup(
      JSON.stringify({ app: "munib-tracker", version: 1, exportedAt: "x", data: {} }),
      TEST_PASSPHRASE,
    );
    await seedCurrent();
    decrypt.mockRejectedValueOnce(new RangeError("out of memory"));

    await expect(unlockBackup(envelopeOf(text), TEST_PASSPHRASE)).rejects.toThrow("out of memory");
    expectNothingWritten();
  });
});
