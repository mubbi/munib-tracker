import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { readMonthShardedMap } from "@/db/month-shards";
import { readJSON, writeJSON } from "@/db/store";
import {
  applyBackup,
  encryptBackup,
  exportBackup,
  readBackupText,
  unlockBackup,
} from "@/lib/backup";
import { OTHER_PASSPHRASE, TEST_PASSPHRASE, tamperBase64 } from "@/test-support/mocks/vault";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

const LOGS = { "fajr::2026-11-29": { prayerId: "fajr", date: "2026-11-29", status: "completed" } };
const JOURNAL = { "2026-11-29": { rating: 4, note: "private reflection" } };

async function seed() {
  await writeJSON(DB_KEYS.prayerLogs, LOGS);
  await writeJSON(DB_KEYS.khushuJournal, JOURNAL);
}

async function encryptedExport(): Promise<string> {
  return encryptBackup(await exportBackup("2026-11-30T08:00:00.000Z"), TEST_PASSPHRASE);
}

function expectEncrypted(text: string) {
  const read = readBackupText(text);
  if (read.kind !== "encrypted") throw new Error(`expected an encrypted backup, got ${read.kind}`);
  return read.envelope;
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe("encrypted backup export / import (MOB-SEC-10)", () => {
  it("round-trips through encrypt → detect → unlock → apply", async () => {
    await seed();
    const text = await encryptedExport();
    expect(text).not.toContain("private reflection");

    await AsyncStorage.clear();
    const result = await unlockBackup(expectEncrypted(text), TEST_PASSPHRASE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.file.exportedAt).toBe("2026-11-30T08:00:00.000Z");
    await applyBackup(result.file);

    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual(LOGS);
    expect(await readJSON(DB_KEYS.khushuJournal, null)).toEqual(JOURNAL);
  });

  it("a wrong passphrase is a clear error and writes nothing", async () => {
    await seed();
    const text = await encryptedExport();
    await AsyncStorage.clear();
    await writeJSON(DB_KEYS.prayerLogs, { current: true });
    const setItem = jest.mocked(AsyncStorage.setItem);
    setItem.mockClear();

    expect(await unlockBackup(expectEncrypted(text), OTHER_PASSPHRASE)).toEqual({
      ok: false,
      error: "wrong_passphrase",
    });
    expect(setItem).not.toHaveBeenCalled();
    expect(await readMonthShardedMap(DB_KEYS.prayerLogs)).toEqual({ current: true });
  });

  it("tampered ciphertext is reported as damaged and writes nothing", async () => {
    await seed();
    const envelope = JSON.parse(await encryptedExport());
    const tampered = JSON.stringify({ ...envelope, ct: tamperBase64(envelope.ct) });

    expect(await unlockBackup(expectEncrypted(tampered), TEST_PASSPHRASE)).toEqual({
      ok: false,
      error: "corrupt",
    });
  });

  it("a truncated file is rejected before any decryption", async () => {
    await seed();
    const text = await encryptedExport();
    expect(readBackupText(text.slice(0, Math.floor(text.length / 2)))).toEqual({
      kind: "parsed",
      result: { ok: false, error: "invalid_json" },
    });
  });

  it("an envelope from a newer app version is refused", async () => {
    await seed();
    const envelope = JSON.parse(await encryptedExport());
    expect(readBackupText(JSON.stringify({ ...envelope, v: 2 }))).toEqual({
      kind: "parsed",
      result: { ok: false, error: "unsupported_version" },
    });
  });

  it("a damaged envelope header is reported as corrupt", async () => {
    await seed();
    const envelope = JSON.parse(await encryptedExport());
    expect(readBackupText(JSON.stringify({ ...envelope, check: "not-base64!" }))).toEqual({
      kind: "parsed",
      result: { ok: false, error: "corrupt" },
    });
  });

  it("legacy plaintext backups import unchanged", async () => {
    await seed();
    const plaintext = await exportBackup("2026-11-30T08:00:00.000Z");

    const read = readBackupText(plaintext);
    expect(read.kind).toBe("parsed");
    if (read.kind !== "parsed" || !read.result.ok) throw new Error("expected a parsed backup");
    expect(read.result.file.data[DB_KEYS.prayerLogs]).toEqual(LOGS);
  });
});
