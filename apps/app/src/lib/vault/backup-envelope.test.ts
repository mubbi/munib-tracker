import { webcrypto } from "node:crypto";

import { OTHER_PASSPHRASE, TEST_PASSPHRASE, tamperBase64 } from "@/test-support/mocks/vault";

import {
  BACKUP_ENVELOPE_VERSION,
  decryptBackupEnvelope,
  detectEncryptedBackup,
  type EncryptedBackupEnvelope,
  encryptBackupText,
} from "./backup-envelope";
import { vaultCrypto as nativeCrypto } from "./crypto.native";
import { createWebVaultCrypto } from "./crypto.web";
import { base64ToBytes } from "./encoding";
import { VaultError } from "./errors";
import { VAULT_SCRYPT_PARAMS } from "./keyring";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

// The web backend runs on WebCrypto; Jest's environment may not expose it.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

// scrypt N=2^15 in pure JS (web backend) takes a few seconds under Jest.
jest.setTimeout(60_000);

const PLAINTEXT = JSON.stringify({
  app: "munib-tracker",
  version: 1,
  exportedAt: "2026-11-30T08:00:00.000Z",
  data: { journal: "خشوع — private note ✓", location: { latitude: 21.4225, longitude: 39.8262 } },
});

const parse = (text: string) => JSON.parse(text) as EncryptedBackupEnvelope;

function expectVaultError(promise: Promise<unknown>, code: VaultError["code"]) {
  return expect(promise).rejects.toMatchObject({ name: "VaultError", code });
}

describe.each([
  ["native (react-native-quick-crypto)", nativeCrypto],
  [
    "web (WebCrypto + @noble scrypt)",
    createWebVaultCrypto({
      get: async () => undefined,
      put: async () => undefined,
      delete: async () => undefined,
    }),
  ],
])("encrypted backup envelope — %s backend", (_name, backend) => {
  it("round-trips the plaintext with the right passphrase", async () => {
    const sealed = await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, backend);
    const detected = detectEncryptedBackup(JSON.parse(sealed));
    expect(detected.kind).toBe("encrypted");
    if (detected.kind !== "encrypted") return;

    expect(await decryptBackupEnvelope(detected.envelope, TEST_PASSPHRASE, backend)).toBe(
      PLAINTEXT,
    );
  });

  it("rejects a wrong passphrase", async () => {
    const envelope = parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, backend));
    await expectVaultError(
      decryptBackupEnvelope(envelope, OTHER_PASSPHRASE, backend),
      "vault-wrong-passphrase",
    );
  });
});

describe("encrypted backup envelope format", () => {
  it("writes a versioned header with the KDF and cipher parameters and no plaintext", async () => {
    const sealed = await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto);
    const envelope = parse(sealed);

    expect(envelope).toMatchObject({
      app: "munib-tracker",
      kind: "encrypted-backup",
      v: BACKUP_ENVELOPE_VERSION,
      kdf: { name: "scrypt", ...VAULT_SCRYPT_PARAMS },
      cipher: { name: "aes-256-gcm" },
    });
    expect(base64ToBytes(envelope.kdf.salt)).toHaveLength(16);
    expect(base64ToBytes(envelope.cipher.iv)).toHaveLength(12);
    expect(sealed).not.toContain("private note");
    expect(sealed).not.toContain("39.8262");
    expect(sealed).not.toContain(TEST_PASSPHRASE);
  });

  it("uses a fresh salt and nonce for every file", async () => {
    const a = parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto));
    const b = parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto));
    expect(a.kdf.salt).not.toBe(b.kdf.salt);
    expect(a.cipher.iv).not.toBe(b.cipher.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it("refuses a passphrase shorter than the vault minimum", async () => {
    await expectVaultError(
      encryptBackupText(PLAINTEXT, "short", nativeCrypto),
      "vault-weak-passphrase",
    );
  });

  it("reports tampered ciphertext as corrupt, not as a wrong passphrase", async () => {
    const envelope = parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto));
    const tampered = { ...envelope, ct: tamperBase64(envelope.ct) };
    await expectVaultError(
      decryptBackupEnvelope(tampered, TEST_PASSPHRASE, nativeCrypto),
      "vault-corrupt",
    );
  });

  it("reports a truncated ciphertext as corrupt", async () => {
    const envelope = parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto));
    const cut = envelope.ct.slice(0, envelope.ct.length - 8);
    const truncated = { ...envelope, ct: cut };
    expect(detectEncryptedBackup(truncated).kind).toBe("encrypted");
    await expectVaultError(
      decryptBackupEnvelope(truncated, TEST_PASSPHRASE, nativeCrypto),
      "vault-corrupt",
    );
  });

  it("binds the header: a swapped nonce fails authentication", async () => {
    const one = parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto));
    const two = parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto));
    await expectVaultError(
      decryptBackupEnvelope({ ...one, cipher: two.cipher }, TEST_PASSPHRASE, nativeCrypto),
      "vault-corrupt",
    );
  });
});

describe("detectEncryptedBackup", () => {
  const valid = async () =>
    parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, nativeCrypto));

  it("ignores plaintext backups and other JSON", () => {
    expect(detectEncryptedBackup(JSON.parse(PLAINTEXT))).toEqual({ kind: "none" });
    expect(detectEncryptedBackup([1, 2])).toEqual({ kind: "none" });
    expect(detectEncryptedBackup(null)).toEqual({ kind: "none" });
  });

  it("refuses a newer envelope version instead of misreading it", async () => {
    expect(detectEncryptedBackup({ ...(await valid()), v: BACKUP_ENVELOPE_VERSION + 1 })).toEqual({
      kind: "invalid",
      error: "unsupported_version",
    });
  });

  it.each([
    ["a missing version", { v: undefined }],
    ["a non-integer version", { v: 1.5 }],
    ["an unknown KDF", { kdf: { name: "pbkdf2", N: 32768, r: 8, p: 1, salt: "AAAA" } }],
    ["an unbounded scrypt cost", { kdfN: 2 ** 24 }],
    ["a short salt", { kdfSalt: "AAAA" }],
    ["an unknown cipher", { cipher: { name: "aes-128-cbc", iv: "AAAAAAAAAAAAAAAA" } }],
    ["a missing check", { check: undefined }],
    ["ciphertext that is not base64", { ct: "%%%" }],
    ["ciphertext shorter than the GCM tag", { ct: "AAAA" }],
  ])("reports %s as corrupt", async (_label, change) => {
    const base = await valid();
    const { kdfN, kdfSalt, ...rest } = change as Record<string, unknown>;
    const envelope = {
      ...base,
      ...rest,
      ...(kdfN != null ? { kdf: { ...base.kdf, N: kdfN } } : {}),
      ...(kdfSalt != null ? { kdf: { ...base.kdf, salt: kdfSalt } } : {}),
    };
    expect(detectEncryptedBackup(envelope)).toEqual({ kind: "invalid", error: "corrupt" });
  });

  it("is a VaultError-free classification (no crypto runs)", () => {
    expect(() =>
      detectEncryptedBackup({ app: "munib-tracker", kind: "encrypted-backup" }),
    ).not.toThrow(VaultError);
  });
});
