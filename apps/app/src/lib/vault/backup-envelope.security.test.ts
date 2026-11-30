import { sha256 } from "@noble/hashes/sha2.js";

import { TEST_PASSPHRASE } from "@/test-support/mocks/vault";

import {
  decryptBackupEnvelope,
  detectEncryptedBackup,
  type EncryptedBackupEnvelope,
  encryptBackupText,
} from "./backup-envelope";
import { vaultCrypto as nativeCrypto } from "./crypto.native";
import { bytesToBase64, utf8Decode } from "./encoding";
import type { VaultCryptoBackend } from "./types";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

/**
 * MOB-SEC-10 hardening of the encrypted backup envelope: the import-side scrypt
 * bounds, the error each kind of damage maps to, and that every header field is
 * authenticated as GCM associated data.
 *
 * `fastBackend` keeps the real AES-256-GCM but swaps scrypt for a cheap hash of
 * the passphrase that ignores salt and cost parameters. That isolates the AAD:
 * a header edit that leaves the derived key (and so the passphrase check)
 * unchanged can only be caught by GCM authentication.
 */
const fastBackend: VaultCryptoBackend = {
  ...nativeCrypto,
  scrypt: async (password) => sha256(password),
};

const PLAINTEXT = JSON.stringify({ app: "munib-tracker", version: 1, data: { note: "سلام ✓" } });

async function seal(backend: VaultCryptoBackend = fastBackend): Promise<EncryptedBackupEnvelope> {
  return JSON.parse(await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, backend));
}

function expectVaultError(promise: Promise<unknown>, code: string) {
  return expect(promise).rejects.toMatchObject({ name: "VaultError", code });
}

describe("scrypt parameter bounds on import", () => {
  const withKdf = (base: EncryptedBackupEnvelope, kdf: Record<string, unknown>) => ({
    ...base,
    kdf: { ...base.kdf, ...kdf },
  });

  it.each([
    ["the minimum cost N=2^14", { N: 2 ** 14 }],
    ["the maximum cost N=2^20", { N: 2 ** 20 }],
    ["r=1", { r: 1 }],
    ["r=16", { r: 16 }],
    ["p=1", { p: 1 }],
    ["p=4", { p: 4 }],
  ])("accepts %s", async (_label, kdf) => {
    expect(detectEncryptedBackup(withKdf(await seal(), kdf)).kind).toBe("encrypted");
  });

  it.each([
    ["N below 2^14", { N: 2 ** 13 }],
    ["N above 2^20", { N: 2 ** 21 }],
    ["N not a power of two", { N: 2 ** 15 + 2 }],
    ["a fractional N", { N: 32768.5 }],
    ["N as a string", { N: "32768" }],
    ["r=0", { r: 0 }],
    ["r=17", { r: 17 }],
    ["a fractional r", { r: 8.5 }],
    ["p=0", { p: 0 }],
    ["p=5", { p: 5 }],
    ["a missing p", { p: undefined }],
  ])("refuses %s as corrupt before any key derivation", async (_label, kdf) => {
    expect(detectEncryptedBackup(withKdf(await seal(), kdf))).toEqual({
      kind: "invalid",
      error: "corrupt",
    });
  });

  it("derives the key with the header's own cost parameters", async () => {
    const scrypt = jest.fn(fastBackend.scrypt);
    const base = await seal();
    const envelope = { ...base, kdf: { ...base.kdf, N: 2 ** 14, r: 4, p: 2 } };

    // The edited header fails authentication — but only after deriving with its own params.
    await expectVaultError(
      decryptBackupEnvelope(envelope, TEST_PASSPHRASE, { ...fastBackend, scrypt }),
      "vault-corrupt",
    );

    expect(scrypt).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      expect.any(Uint8Array),
      { N: 2 ** 14, r: 4, p: 2 },
      32,
    );
  });
});

describe("header fields the detector must refuse", () => {
  it.each([
    ["a salt that is base64-shaped but not canonical", { kdfSalt: "AAAAA" }],
    ["a salt of the wrong length", { kdfSalt: bytesToBase64(new Uint8Array(8)) }],
    ["a nonce of the wrong length", { iv: bytesToBase64(new Uint8Array(16)) }],
    ["a check of the wrong length", { check: bytesToBase64(new Uint8Array(8)) }],
    ["a ciphertext of exactly the tag length", { ct: bytesToBase64(new Uint8Array(16)) }],
    ["a null kdf", { kdf: null }],
    ["a null cipher", { cipher: null }],
    ["a version of 0", { v: 0 }],
  ])("reports %s as corrupt", async (_label, change) => {
    const base = await seal();
    const { kdfSalt, iv, ...rest } = change as Record<string, unknown>;
    const envelope = {
      ...base,
      ...rest,
      ...(kdfSalt !== undefined ? { kdf: { ...base.kdf, salt: kdfSalt } } : {}),
      ...(iv !== undefined ? { cipher: { ...base.cipher, iv } } : {}),
    };
    expect(detectEncryptedBackup(envelope)).toEqual({ kind: "invalid", error: "corrupt" });
  });

  it("ignores JSON that is not from this app or not an encrypted backup", async () => {
    const base = await seal();
    expect(detectEncryptedBackup({ ...base, app: "other-app" })).toEqual({ kind: "none" });
    expect(detectEncryptedBackup({ ...base, kind: "backup" })).toEqual({ kind: "none" });
    expect(detectEncryptedBackup("encrypted-backup")).toEqual({ kind: "none" });
  });
});

describe("header binding (associated data)", () => {
  it("round-trips with an untouched header", async () => {
    expect(await decryptBackupEnvelope(await seal(), TEST_PASSPHRASE, fastBackend)).toBe(PLAINTEXT);
  });

  it.each([
    ["the scrypt cost N", { N: 2 ** 14 }],
    ["the block size r", { r: 4 }],
    ["the parallelism p", { p: 2 }],
  ])("rejects an edited %s as corrupt even when the key still matches", async (_label, kdf) => {
    const base = await seal();
    const edited = { ...base, kdf: { ...base.kdf, ...kdf } };
    // The key (and so the passphrase check) is unchanged — only the AAD differs.
    expect(detectEncryptedBackup(edited).kind).toBe("encrypted");
    await expectVaultError(
      decryptBackupEnvelope(edited, TEST_PASSPHRASE, fastBackend),
      "vault-corrupt",
    );
  });

  it("binds every header field into the AAD it encrypts with", async () => {
    const aesGcmEncrypt = jest.fn(fastBackend.aesGcmEncrypt);
    const envelope: EncryptedBackupEnvelope = JSON.parse(
      await encryptBackupText(PLAINTEXT, TEST_PASSPHRASE, { ...fastBackend, aesGcmEncrypt }),
    );
    const aad = utf8Decode(aesGcmEncrypt.mock.calls[0]?.[3] as Uint8Array);

    expect(aad).toBe(
      [
        "munib-backup",
        `v${envelope.v}`,
        "scrypt",
        envelope.kdf.N,
        envelope.kdf.r,
        envelope.kdf.p,
        envelope.kdf.salt,
        "aes-256-gcm",
        envelope.cipher.iv,
        envelope.check,
      ].join(":"),
    );
  });

  it("decrypts with the same AAD the header describes", async () => {
    const envelope = await seal();
    const aesGcmDecrypt = jest.fn(fastBackend.aesGcmDecrypt);

    await decryptBackupEnvelope(envelope, TEST_PASSPHRASE, { ...fastBackend, aesGcmDecrypt });

    const aad = utf8Decode(aesGcmDecrypt.mock.calls[0]?.[3] as Uint8Array);
    expect(aad).toContain(`:${envelope.kdf.salt}:`);
    expect(aad).toContain(`:${envelope.cipher.iv}:`);
    expect(aad.endsWith(`:${envelope.check}`)).toBe(true);
  });
});

describe("wrong passphrase vs corrupt", () => {
  it("reports a wrong passphrase before any decryption runs", async () => {
    const aesGcmDecrypt = jest.fn(fastBackend.aesGcmDecrypt);
    await expectVaultError(
      decryptBackupEnvelope(await seal(), "a different passphrase", {
        ...fastBackend,
        aesGcmDecrypt,
      }),
      "vault-wrong-passphrase",
    );
    expect(aesGcmDecrypt).not.toHaveBeenCalled();
  });

  it("treats a check of a different length as a wrong passphrase, not a crash", async () => {
    const envelope = { ...(await seal()), check: bytesToBase64(new Uint8Array(8)) };
    await expectVaultError(
      decryptBackupEnvelope(envelope, TEST_PASSPHRASE, fastBackend),
      "vault-wrong-passphrase",
    );
  });

  it("matches the passphrase after NFKC normalisation", async () => {
    const envelope: EncryptedBackupEnvelope = JSON.parse(
      await encryptBackupText(PLAINTEXT, "ｃｏｒｒｅｃｔ ｈｏｒｓｅ", fastBackend),
    );
    expect(await decryptBackupEnvelope(envelope, "correct horse", fastBackend)).toBe(PLAINTEXT);
  });

  it("never puts the passphrase in the error", async () => {
    const error = await decryptBackupEnvelope(await seal(), "my secret phrase 123", fastBackend)
      .then(() => null)
      .catch((caught: unknown) => caught);
    expect(String(error)).not.toContain("my secret phrase 123");
    expect(JSON.stringify(error)).not.toContain("my secret phrase 123");
  });

  it.each([
    ["with TextDecoder", false],
    ["with the portable decoder", true],
  ])("reports authenticated but malformed UTF-8 as corrupt (%s)", async (_label, noDecoder) => {
    const original = globalThis.TextDecoder;
    if (noDecoder) (globalThis as { TextDecoder?: unknown }).TextDecoder = undefined;
    try {
      const backend = { ...fastBackend, aesGcmDecrypt: async () => Uint8Array.of(0xc3, 0x28) };
      await expectVaultError(
        decryptBackupEnvelope(await seal(), TEST_PASSPHRASE, backend),
        "vault-corrupt",
      );
    } finally {
      globalThis.TextDecoder = original;
    }
  });
});

describe("runtimes without full TextEncoder / TextDecoder", () => {
  function replaceGlobal<K extends "TextEncoder" | "TextDecoder">(key: K, value: unknown) {
    const original = globalThis[key];
    (globalThis as Record<string, unknown>)[key] = value;
    return () => {
      (globalThis as Record<string, unknown>)[key] = original;
    };
  }

  class Throwing {
    constructor() {
      throw new TypeError("unsupported option");
    }
  }

  it.each([
    ["missing", undefined],
    ["throwing", Throwing],
  ])("still round-trips with a %s TextEncoder and TextDecoder", async (_label, value) => {
    const restoreEncoder = replaceGlobal("TextEncoder", value);
    const restoreDecoder = replaceGlobal("TextDecoder", value);
    let envelope: EncryptedBackupEnvelope;
    let plain: string;
    try {
      envelope = await seal();
      plain = await decryptBackupEnvelope(envelope, TEST_PASSPHRASE, fastBackend);
    } finally {
      restoreEncoder();
      restoreDecoder();
    }
    expect(plain).toBe(PLAINTEXT);
    // The portable encoder writes the same bytes: the native runtime opens the file too.
    expect(await decryptBackupEnvelope(envelope, TEST_PASSPHRASE, fastBackend)).toBe(PLAINTEXT);
  });
});
