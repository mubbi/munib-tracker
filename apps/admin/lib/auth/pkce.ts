import { createHash, randomBytes } from "node:crypto";

/** HttpOnly cookie holding the PKCE verifier between /signin and the callback. */
export const PKCE_COOKIE = "mt_admin_oauth_pkce";

/**
 * RFC 7636 code verifier: 32 random bytes, base64url (43 chars, within 43–128).
 * It never appears in a URL — only its S256 challenge goes to Google — so an
 * intercepted authorization code can't be redeemed without the cookie.
 */
export function createPkceVerifier(): string {
  return randomBytes(32).toString("base64url");
}

export function pkceChallengeS256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Shape check for a verifier read back from the cookie. */
export function isPlausiblePkceVerifier(value: string | undefined): value is string {
  return typeof value === "string" && /^[A-Za-z0-9\-._~]{43,128}$/.test(value);
}
