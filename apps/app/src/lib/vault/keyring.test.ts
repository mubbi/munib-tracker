import { sha256 } from "@noble/hashes/sha2.js";

import { vaultCrypto } from "./crypto.native";
import { deriveKeyId } from "./envelope";
import {
  createKeyring,
  derivePassphraseKek,
  isRecoveryCodeWellFormed,
  isVaultKeyring,
  mergeKeyrings,
  normalizePassphrase,
  parseRecoveryWords,
  passphraseLength,
  regenerateRecoveryCode,
  rewrapPassphrase,
  unwrapWithPassphrase,
  unwrapWithRecoveryCode,
  VAULT_SCRYPT_PARAMS,
} from "./keyring";
import type { VaultCryptoBackend, VaultKeyring } from "./types";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

const PASSPHRASE = "correct horse battery";
const T1 = "2026-11-01T00:00:00.000Z";
const T2 = "2026-11-02T00:00:00.000Z";
const T3 = "2026-11-03T00:00:00.000Z";

/** Real AES-GCM with a cheap stand-in for scrypt (keeps the suite fast). */
const backend: VaultCryptoBackend = {
  ...vaultCrypto,
  scrypt: async (password, salt) => {
    const input = new Uint8Array(password.length + salt.length);
    input.set(password, 0);
    input.set(salt, password.length);
    return sha256(input);
  },
};

const dekA = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const dekB = Uint8Array.from({ length: 32 }, (_, i) => 200 - i);

/** Backend whose decrypt always "succeeds" with `result`. */
function decryptingTo(result: Uint8Array): VaultCryptoBackend {
  return { ...backend, aesGcmDecrypt: async () => result };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ name: "VaultError", code });
}

describe("vault keyring", () => {
  afterEach(() => jest.restoreAllMocks());

  describe("passphrase handling", () => {
    it("normalises to NFKC and counts code points", () => {
      expect(normalizePassphrase("ﬁ")).toBe("fi");
      expect(passphraseLength("😀😀")).toBe(2);
    });

    it("keeps the passphrase as typed when normalisation is unavailable", () => {
      jest.spyOn(String.prototype, "normalize").mockImplementation(() => {
        throw new RangeError("unsupported");
      });
      expect(normalizePassphrase("ﬁ")).toBe("ﬁ");
    });

    it("derives the KEK with the default scrypt params", async () => {
      const scrypt = jest.fn(async () => new Uint8Array(32));
      const salt = new Uint8Array(16);
      await derivePassphraseKek({ ...backend, scrypt }, "pass", salt);
      expect(scrypt).toHaveBeenCalledWith(expect.any(Uint8Array), salt, VAULT_SCRYPT_PARAMS, 32);
    });
  });

  describe("recovery words", () => {
    it("parses numbered, comma and line separated input", () => {
      expect(parseRecoveryWords("1. Apple, banana\n2) cherry;  date")).toEqual([
        "apple",
        "banana",
        "cherry",
        "date",
      ]);
      expect(parseRecoveryWords(["Apple", "Banana"])).toEqual(["apple", "banana"]);
    });

    it("tells a well-formed code from a malformed one", async () => {
      const { recoveryWords } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      expect(isRecoveryCodeWellFormed(recoveryWords)).toBe(true);
      expect(isRecoveryCodeWellFormed(recoveryWords.join(" "))).toBe(true);
      expect(isRecoveryCodeWellFormed(recoveryWords.slice(1))).toBe(false);
      expect(isRecoveryCodeWellFormed("not a recovery code")).toBe(false);
    });
  });

  describe("unwrapping", () => {
    it("unwraps with the passphrase and the recovery code", async () => {
      const { keyring, recoveryWords } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      await expect(unwrapWithPassphrase(backend, keyring, PASSPHRASE)).resolves.toEqual(dekA);
      await expect(unwrapWithRecoveryCode(backend, keyring, recoveryWords)).resolves.toEqual(dekA);
    });

    it("refuses a malformed keyring", async () => {
      const bad = { v: 1 } as unknown as VaultKeyring;
      await expectCode(unwrapWithPassphrase(backend, bad, PASSPHRASE), "vault-corrupt");
      await expectCode(unwrapWithRecoveryCode(backend, bad, "words"), "vault-corrupt");
    });

    it("treats an unwrapped key of the wrong size as a wrong passphrase", async () => {
      const { keyring } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      await expectCode(
        unwrapWithPassphrase(decryptingTo(new Uint8Array(16)), keyring, PASSPHRASE),
        "vault-wrong-passphrase",
      );
    });

    it("reports a key that does not match the keyring id as corrupt", async () => {
      const { keyring, recoveryWords } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      await expectCode(
        unwrapWithPassphrase(decryptingTo(dekB), keyring, PASSPHRASE),
        "vault-corrupt",
      );
      await expectCode(
        unwrapWithRecoveryCode(decryptingTo(dekB), keyring, recoveryWords),
        "vault-corrupt",
      );
    });

    it("reports another vault's code as the wrong recovery code", async () => {
      const { keyring } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      const other = await createKeyring(backend, dekB, PASSPHRASE, T1);
      await expectCode(
        unwrapWithRecoveryCode(backend, keyring, other.recoveryWords),
        "vault-wrong-recovery-code",
      );
    });
  });

  describe("rotation", () => {
    it("refuses to rewrap or regenerate under a different key", async () => {
      const { keyring } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      await expectCode(
        rewrapPassphrase(backend, keyring, dekB, "another passphrase", T2),
        "vault-key-mismatch",
      );
      await expectCode(regenerateRecoveryCode(backend, keyring, dekB, T2), "vault-key-mismatch");
    });

    it("stamps only the rotated copy", async () => {
      const { keyring } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      const rewrapped = await rewrapPassphrase(backend, keyring, dekA, "another passphrase", T2);
      expect(rewrapped.passphrase.updatedAt).toBe(T2);
      expect(rewrapped.recovery.updatedAt).toBe(T1);
      const regenerated = await regenerateRecoveryCode(backend, rewrapped, dekA, T3);
      expect(regenerated.keyring.passphrase.updatedAt).toBe(T2);
      expect(regenerated.keyring.recovery.updatedAt).toBe(T3);
    });
  });

  describe("mergeKeyrings", () => {
    it("returns whichever side is a valid keyring", async () => {
      const { keyring } = await createKeyring(backend, dekA, PASSPHRASE, T1);
      expect(isVaultKeyring(keyring)).toBe(true);
      expect(mergeKeyrings(keyring, { junk: true })).toBe(keyring);
      expect(mergeKeyrings(null, keyring)).toBe(keyring);
      expect(mergeKeyrings("nope", [keyring])).toBeNull();
    });

    it("breaks a same-stamp tie deterministically on the wrapped copy", async () => {
      const first = (await createKeyring(backend, dekA, PASSPHRASE, T1)).keyring;
      const second = (await createKeyring(backend, dekA, PASSPHRASE, T1)).keyring;
      const merged = mergeKeyrings(first, second) as VaultKeyring;
      expect(mergeKeyrings(second, first)).toEqual(merged);
      // Each copy is picked on its own, so the result may mix the two keyrings.
      expect([first.passphrase, second.passphrase]).toContainEqual(merged.passphrase);
      expect([first.recovery, second.recovery]).toContainEqual(merged.recovery);
      await expect(unwrapWithPassphrase(backend, merged, PASSPHRASE)).resolves.toEqual(dekA);
    });

    it("keeps the older keyring when two different keys were created", async () => {
      const older = (await createKeyring(backend, dekA, PASSPHRASE, T1)).keyring;
      const newer = (await createKeyring(backend, dekB, PASSPHRASE, T2)).keyring;
      expect(mergeKeyrings(older, newer)).toBe(older);
      expect(mergeKeyrings(newer, older)).toBe(older);
    });

    it("breaks a same-time race between two keys on the key id", async () => {
      const a = (await createKeyring(backend, dekA, PASSPHRASE, T1)).keyring;
      const b = (await createKeyring(backend, dekB, PASSPHRASE, T1)).keyring;
      const expected = deriveKeyId(dekA) < deriveKeyId(dekB) ? a : b;
      expect(mergeKeyrings(a, b)).toBe(expected);
      expect(mergeKeyrings(b, a)).toBe(expected);
    });
  });
});
