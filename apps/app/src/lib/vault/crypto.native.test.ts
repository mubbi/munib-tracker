import {
  mockGetSecureItem,
  mockSecureStore,
  mockSetSecureItem,
  resetSafeSecureStoreMock,
} from "@/test-support/mocks/safe-secure-store";
import { VAULT_DEK_SECURE_KEY, vaultCrypto } from "./crypto.native";
import { bytesToBase64 } from "./encoding";
import type { VaultCryptoBackend } from "./types";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

/**
 * Runs `use` against a fresh copy of the backend with `factory` standing in for
 * the native module. The backend requires quick-crypto lazily on first use, so
 * `use` must touch it synchronously, while the isolated registry is active.
 * The registry is reset first: an isolated registry still reuses mocks already
 * instantiated in the main one.
 */
function withQuickCrypto<T>(
  factory: () => unknown,
  use: (backend: VaultCryptoBackend) => T,
  nitroReady = true,
): T {
  let result: { value: T } | undefined;
  jest.resetModules();
  jest.isolateModules(() => {
    jest.doMock("react-native-quick-crypto", factory);
    jest.doMock("@/lib/crypto/nitro-ready", () => ({ isNitroReady: () => nitroReady }));
    const backend = (require("./crypto.native") as typeof import("./crypto.native")).vaultCrypto;
    result = { value: use(backend) };
  });
  if (!result) throw new Error("isolateModules did not run");
  return result.value;
}

const scryptWith = (backend: VaultCryptoBackend) =>
  backend.scrypt(new Uint8Array(1), new Uint8Array(16), { N: 2, r: 1, p: 1 }, 32);

const key = Uint8Array.from({ length: 32 }, (_, i) => i);
const iv = new Uint8Array(12);
const aad = new Uint8Array([1, 2, 3]);

describe("native vault crypto", () => {
  beforeEach(resetSafeSecureStoreMock);
  afterEach(() => {
    jest.doMock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
  });

  it("returns plain Uint8Array random bytes", () => {
    const bytes = vaultCrypto.randomBytes(16);
    expect(bytes).toHaveLength(16);
    expect(Object.getPrototypeOf(bytes)).toBe(Uint8Array.prototype);
  });

  it("copies ArrayBuffer results from the native module", () => {
    const bytes = withQuickCrypto(
      () => ({ randomBytes: (length: number) => new Uint8Array(length).fill(7).buffer }),
      (backend) => backend.randomBytes(3),
    );
    expect([...bytes]).toEqual([7, 7, 7]);
  });

  it("round-trips AES-256-GCM with the tag appended", async () => {
    const plaintext = new Uint8Array([10, 20, 30]);
    const sealed = await vaultCrypto.aesGcmEncrypt(key, iv, plaintext, aad);
    expect(sealed).toHaveLength(plaintext.length + 16);
    await expect(vaultCrypto.aesGcmDecrypt(key, iv, sealed, aad)).resolves.toEqual(plaintext);
  });

  it("refuses ciphertext shorter than the tag", async () => {
    await expect(vaultCrypto.aesGcmDecrypt(key, iv, new Uint8Array(8), aad)).rejects.toMatchObject({
      code: "vault-corrupt",
    });
  });

  it("derives scrypt keys", async () => {
    const derived = await vaultCrypto.scrypt(
      new Uint8Array([1]),
      new Uint8Array(16),
      { N: 1024, r: 8, p: 1 },
      32,
    );
    expect(derived).toHaveLength(32);
  });

  it("rejects with the native scrypt error", async () => {
    const pending = withQuickCrypto(
      () => ({
        scrypt: (...args: unknown[]) => {
          const callback = args[4] as (error: Error | null) => void;
          callback(new Error("scrypt failed"));
        },
      }),
      scryptWith,
    );
    await expect(pending).rejects.toThrow("scrypt failed");
  });

  it("reports a scrypt that yields nothing as unavailable", async () => {
    const pending = withQuickCrypto(
      () => ({
        scrypt: (...args: unknown[]) => {
          const callback = args[4] as (error: Error | null, derived?: Uint8Array) => void;
          callback(null, undefined);
        },
      }),
      scryptWith,
    );
    await expect(pending).rejects.toMatchObject({ code: "vault-unavailable" });
  });

  it("reports a missing native module as unavailable", () => {
    const attempt = withQuickCrypto(
      () => {
        throw new Error("Nitro module not linked");
      },
      (backend) => {
        try {
          backend.randomBytes(4);
          return null;
        } catch (error) {
          return error;
        }
      },
    );
    expect(attempt).toMatchObject({ name: "VaultError", code: "vault-unavailable" });
  });

  it("never requires quick-crypto when Nitro can't load (a fatal error in Metro)", () => {
    const factory = jest.fn(() => require("react-native-quick-crypto/jest"));
    const attempt = withQuickCrypto(
      factory,
      (backend) => {
        try {
          backend.randomBytes(4);
          return null;
        } catch (error) {
          return error;
        }
      },
      false,
    );
    expect(attempt).toMatchObject({ name: "VaultError", code: "vault-unavailable" });
    expect(factory).not.toHaveBeenCalled();
  });

  describe("device key custody", () => {
    it("saves, loads and deletes the DEK in secure storage", async () => {
      await vaultCrypto.saveDek(key);
      expect(mockSecureStore.get(VAULT_DEK_SECURE_KEY)).toBe(bytesToBase64(key));
      await expect(vaultCrypto.loadDek()).resolves.toEqual(key);
      expect(mockGetSecureItem).toHaveBeenCalledWith(VAULT_DEK_SECURE_KEY, {
        throwOnAccessDenied: true,
      });

      await vaultCrypto.deleteDek();
      expect(mockSecureStore.has(VAULT_DEK_SECURE_KEY)).toBe(false);
      await expect(vaultCrypto.loadDek()).resolves.toBeNull();
    });

    it("throws unavailable when the keychain refuses the write", async () => {
      mockSetSecureItem.mockResolvedValueOnce(false);
      await expect(vaultCrypto.saveDek(key)).rejects.toMatchObject({ code: "vault-unavailable" });
    });

    it("treats a locked keychain as a transient key-unavailable error", async () => {
      mockGetSecureItem.mockRejectedValueOnce(new Error("User interaction is not allowed."));
      await expect(vaultCrypto.loadDek()).rejects.toMatchObject({ code: "vault-key-unavailable" });
    });

    it("rethrows any other secure-store failure", async () => {
      mockGetSecureItem.mockRejectedValueOnce(new Error("keystore exploded"));
      await expect(vaultCrypto.loadDek()).rejects.toThrow("keystore exploded");
    });

    it("ignores a stored value that is not base64", async () => {
      mockSecureStore.set(VAULT_DEK_SECURE_KEY, "not base64!");
      await expect(vaultCrypto.loadDek()).resolves.toBeNull();
    });

    it("ignores a stored key of the wrong length", async () => {
      mockSecureStore.set(VAULT_DEK_SECURE_KEY, bytesToBase64(new Uint8Array(16)));
      await expect(vaultCrypto.loadDek()).resolves.toBeNull();
    });
  });
});
