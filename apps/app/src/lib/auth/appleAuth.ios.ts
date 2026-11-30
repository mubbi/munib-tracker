import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";

export type AppleNativeCredential = {
  identityToken: string | null;
  fullName?: { givenName?: string | null; familyName?: string | null } | null;
  email?: string | null;
  /**
   * Raw nonce for this sign-in. Apple received only its SHA-256, which it
   * embeds in the identity token; the API re-hashes this value and compares, so
   * a captured identity token cannot be replayed without it.
   */
  nonce?: string;
};

export async function isAppleAuthAvailable(): Promise<boolean> {
  return AppleAuthentication.isAvailableAsync();
}

export async function signInWithAppleNative(): Promise<AppleNativeCredential> {
  const nonce = `${Crypto.randomUUID()}${Crypto.randomUUID()}`;
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce);
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
    nonce: hashedNonce,
  });
  return {
    identityToken: credential.identityToken,
    fullName: credential.fullName,
    email: credential.email,
    nonce,
  };
}
