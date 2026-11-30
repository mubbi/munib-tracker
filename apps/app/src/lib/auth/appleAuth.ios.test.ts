import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";

import { signInWithAppleNative } from "@/lib/auth/appleAuth.ios";

jest.mock("expo-apple-authentication", () => ({
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  isAvailableAsync: jest.fn(async () => true),
  signInAsync: jest.fn(),
}));

jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  randomUUID: jest.fn(),
  digestStringAsync: jest.fn(async (_algorithm: string, data: string) => `sha256(${data})`),
}));

const signInAsync = AppleAuthentication.signInAsync as jest.Mock;
const randomUUID = Crypto.randomUUID as jest.Mock;

describe("signInWithAppleNative (iOS)", () => {
  beforeEach(() => {
    signInAsync.mockReset().mockResolvedValue({
      identityToken: "apple.id.token",
      fullName: { givenName: "Amina", familyName: "Khan" },
      email: "a@example.com",
    });
    randomUUID.mockReset().mockReturnValueOnce("uuid-1").mockReturnValueOnce("uuid-2");
  });

  it("gives Apple only the SHA-256 of the nonce and returns the raw value for the API", async () => {
    const credential = await signInWithAppleNative();

    expect(Crypto.digestStringAsync).toHaveBeenCalledWith("SHA-256", "uuid-1uuid-2");
    expect(signInAsync).toHaveBeenCalledWith(
      expect.objectContaining({ nonce: "sha256(uuid-1uuid-2)" }),
    );
    // The raw nonce never goes to Apple, so it cannot be read back from the token.
    expect(JSON.stringify(signInAsync.mock.calls[0])).not.toContain('"uuid-1uuid-2"');
    expect(credential).toEqual({
      identityToken: "apple.id.token",
      fullName: { givenName: "Amina", familyName: "Khan" },
      email: "a@example.com",
      nonce: "uuid-1uuid-2",
    });
  });

  it("uses a fresh nonce for every sign-in", async () => {
    randomUUID.mockReset().mockImplementation(() => `u${randomUUID.mock.calls.length}`);
    const first = await signInWithAppleNative();
    const second = await signInWithAppleNative();
    expect(first.nonce).not.toBe(second.nonce);
  });
});
