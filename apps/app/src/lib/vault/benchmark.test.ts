import { benchmarkVaultKdf, VAULT_KDF_TARGET_MS } from "./benchmark";
import { VAULT_SALT_BYTES, VAULT_SCRYPT_PARAMS } from "./keyring";
import type { VaultCryptoBackend } from "./types";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

function fakeBackend(): VaultCryptoBackend & { scrypt: jest.Mock; randomBytes: jest.Mock } {
  return {
    platform: "web",
    randomBytes: jest.fn((length: number) => new Uint8Array(length)),
    scrypt: jest.fn(async () => new Uint8Array(32)),
    aesGcmEncrypt: jest.fn(),
    aesGcmDecrypt: jest.fn(),
    loadDek: jest.fn(),
    saveDek: jest.fn(),
    deleteDek: jest.fn(),
  };
}

/** A clock that advances by the given step on every read pair (start, end). */
function clock(durations: number[]): () => number {
  let t = 0;
  let reads = 0;
  return () => {
    if (reads % 2 === 1) t += durations[(reads - 1) / 2] ?? 0;
    reads += 1;
    return t;
  };
}

describe("benchmarkVaultKdf", () => {
  it("times each run and reports the median against the target", async () => {
    const backend = fakeBackend();
    const params = { N: 1024, r: 8, p: 1 };
    const result = await benchmarkVaultKdf(3, params, backend, clock([900, 300, 2000]));

    expect(result).toEqual({
      platform: "web",
      params,
      runsMs: [900, 300, 2000],
      medianMs: 900,
      withinTarget: true,
    });
    expect(backend.scrypt).toHaveBeenCalledTimes(3);
    expect(backend.randomBytes).toHaveBeenCalledWith(VAULT_SALT_BYTES);
    expect(backend.scrypt).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      expect.any(Uint8Array),
      params,
      32,
    );
  });

  it("flags a median over the target", async () => {
    const result = await benchmarkVaultKdf(
      1,
      VAULT_SCRYPT_PARAMS,
      fakeBackend(),
      clock([VAULT_KDF_TARGET_MS + 1]),
    );
    expect(result.withinTarget).toBe(false);
  });

  it("always runs at least once", async () => {
    const backend = fakeBackend();
    const result = await benchmarkVaultKdf(0, VAULT_SCRYPT_PARAMS, backend, clock([5]));
    expect(result.runsMs).toEqual([5]);
    expect(backend.scrypt).toHaveBeenCalledTimes(1);
  });

  it("defaults to three runs of the real KDF on this device's backend", async () => {
    const result = await benchmarkVaultKdf();
    expect(result.platform).toBe("native");
    expect(result.params).toEqual(VAULT_SCRYPT_PARAMS);
    expect(result.runsMs).toHaveLength(3);
    expect(result.medianMs).toBeGreaterThanOrEqual(0);
  });
});
