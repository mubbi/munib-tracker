import { vaultCrypto } from "./crypto.native";
import { bytesToBase64, utf8Encode } from "./encoding";
import {
  deriveKeyId,
  isVaultEnvelope,
  openBytes,
  openDocument,
  sealBytes,
  sealDocument,
  sealedBytesKeyId,
  VAULT_IV_BYTES,
  VAULT_MAX_RECORD_BYTES,
} from "./envelope";
import { VaultError } from "./errors";
import type { VaultCryptoBackend, VaultEnvelope } from "./types";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

const NOW = "2026-11-23T00:00:00.000Z";
const dek = Uint8Array.from({ length: 32 }, (_, i) => i);
const otherDek = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);

/** The native backend with its decrypt step replaced. */
function withDecrypt(decrypt: VaultCryptoBackend["aesGcmDecrypt"]): VaultCryptoBackend {
  return { ...vaultCrypto, aesGcmDecrypt: decrypt };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ name: "VaultError", code });
}

describe("vault envelope", () => {
  it("derives a stable 16-hex-character key id per key", () => {
    expect(deriveKeyId(dek)).toMatch(/^[0-9a-f]{16}$/);
    expect(deriveKeyId(dek)).toBe(deriveKeyId(Uint8Array.from(dek)));
    expect(deriveKeyId(dek)).not.toBe(deriveKeyId(otherDek));
  });

  describe("isVaultEnvelope", () => {
    const valid: VaultEnvelope = {
      v: 1,
      alg: "A256GCM",
      keyId: "0123456789abcdef",
      iv: "AAAAAAAAAAAAAAAA",
      ct: "AAAA",
      updatedAt: NOW,
    };

    it("accepts a well-formed envelope", () => {
      expect(isVaultEnvelope(valid)).toBe(true);
    });

    it.each([
      ["null", null],
      ["a string", "envelope"],
      ["an array", [valid]],
      ["a wrong version", { ...valid, v: 2 }],
      ["a wrong algorithm", { ...valid, alg: "A128GCM" }],
      ["a numeric key id", { ...valid, keyId: 12 }],
      ["a short key id", { ...valid, keyId: "abc" }],
      ["a missing iv", { ...valid, iv: undefined }],
      ["a non-base64 iv", { ...valid, iv: "%%%%" }],
      ["a missing ciphertext", { ...valid, ct: 3 }],
      ["an empty ciphertext", { ...valid, ct: "" }],
      ["a non-base64 ciphertext", { ...valid, ct: "a b!" }],
      ["a missing timestamp", { ...valid, updatedAt: 0 }],
      ["a non-ISO timestamp", { ...valid, updatedAt: "yesterday" }],
    ])("rejects %s", (_label, value) => {
      expect(isVaultEnvelope(value)).toBe(false);
    });
  });

  describe("documents", () => {
    it("seals and opens a JSON document", async () => {
      const envelope = await sealDocument(vaultCrypto, dek, "debts", { a: [1, 2] }, NOW);
      expect(envelope).toMatchObject({ v: 1, alg: "A256GCM", keyId: deriveKeyId(dek) });
      expect(envelope.updatedAt).toBe(NOW);
      await expect(openDocument(vaultCrypto, dek, "debts", envelope)).resolves.toEqual({
        a: [1, 2],
      });
    });

    it("refuses a document over the sync cap", async () => {
      const big = "x".repeat(VAULT_MAX_RECORD_BYTES);
      await expectCode(sealDocument(vaultCrypto, dek, "debts", { big }, NOW), "vault-too-large");
    });

    it("reports a malformed envelope as corrupt", async () => {
      await expectCode(openDocument(vaultCrypto, dek, "debts", { v: 1 }), "vault-corrupt");
    });

    it("reports a different key as a key mismatch", async () => {
      const envelope = await sealDocument(vaultCrypto, dek, "debts", 1, NOW);
      await expectCode(
        openDocument(vaultCrypto, otherDek, "debts", envelope),
        "vault-key-mismatch",
      );
    });

    it("reports a wrong-length nonce as corrupt", async () => {
      const envelope = await sealDocument(vaultCrypto, dek, "debts", 1, NOW);
      const shortIv = { ...envelope, iv: bytesToBase64(new Uint8Array(VAULT_IV_BYTES - 4)) };
      await expectCode(openDocument(vaultCrypto, dek, "debts", shortIv), "vault-corrupt");
    });

    it("reports a document swapped to another id as corrupt", async () => {
      const envelope = await sealDocument(vaultCrypto, dek, "debts", 1, NOW);
      await expectCode(openDocument(vaultCrypto, dek, "khushu", envelope), "vault-corrupt");
    });

    it("passes an unavailable backend through unchanged", async () => {
      const envelope = await sealDocument(vaultCrypto, dek, "debts", 1, NOW);
      const backend = withDecrypt(async () => {
        throw new VaultError("vault-unavailable");
      });
      await expectCode(openDocument(backend, dek, "debts", envelope), "vault-unavailable");
    });

    it("maps other vault errors from the backend to corrupt", async () => {
      const envelope = await sealDocument(vaultCrypto, dek, "debts", 1, NOW);
      const backend = withDecrypt(async () => {
        throw new VaultError("vault-locked");
      });
      await expectCode(openDocument(backend, dek, "debts", envelope), "vault-corrupt");
    });

    it("reports plaintext that is not JSON as corrupt", async () => {
      const envelope = await sealDocument(vaultCrypto, dek, "debts", 1, NOW);
      const backend = withDecrypt(async () => utf8Encode("not json {"));
      await expectCode(openDocument(backend, dek, "debts", envelope), "vault-corrupt");
    });
  });

  describe("binary files", () => {
    const photo = Uint8Array.from({ length: 64 }, (_, i) => i * 3);

    it("seals with an MVF1 header and opens it again", async () => {
      const sealed = await sealBytes(vaultCrypto, dek, "file-1", photo);
      expect(String.fromCharCode(...sealed.subarray(0, 4))).toBe("MVF1");
      expect(sealedBytesKeyId(sealed)).toBe(deriveKeyId(dek));
      await expect(openBytes(vaultCrypto, dek, "file-1", sealed)).resolves.toEqual(photo);
    });

    it("does not recognise data that is too short", () => {
      expect(sealedBytesKeyId(new Uint8Array(40))).toBeNull();
    });

    it("does not recognise data without the magic header", async () => {
      const sealed = await sealBytes(vaultCrypto, dek, "file-1", photo);
      sealed[0] = 0;
      expect(sealedBytesKeyId(sealed)).toBeNull();
      await expectCode(openBytes(vaultCrypto, dek, "file-1", sealed), "vault-corrupt");
    });

    it("reports a file sealed under another key as a key mismatch", async () => {
      const sealed = await sealBytes(vaultCrypto, dek, "file-1", photo);
      await expectCode(openBytes(vaultCrypto, otherDek, "file-1", sealed), "vault-key-mismatch");
    });

    it("reports a file swapped to another id as corrupt", async () => {
      const sealed = await sealBytes(vaultCrypto, dek, "file-1", photo);
      await expectCode(openBytes(vaultCrypto, dek, "file-2", sealed), "vault-corrupt");
    });

    it("passes an unavailable backend through unchanged", async () => {
      const sealed = await sealBytes(vaultCrypto, dek, "file-1", photo);
      const backend = withDecrypt(async () => {
        throw new VaultError("vault-unavailable");
      });
      await expectCode(openBytes(backend, dek, "file-1", sealed), "vault-unavailable");
    });
  });
});
