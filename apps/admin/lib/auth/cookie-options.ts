import "server-only";
import type { NextResponse } from "next/server";
import { getAdminEnv } from "../env";
import { isSecureAuthCookieOrigin } from "./constants";

/**
 * Attributes shared by every admin auth cookie (session, OAuth state, PKCE
 * verifier) — set and cleared alike. `Secure` follows the RESOLVED admin
 * origin (`getAdminEnv().ADMIN_URL`, which falls back to the https production
 * origin when `ADMIN_URL` is unset), never the raw env var.
 */
export function authCookieAttributes() {
  return {
    httpOnly: true,
    secure: isSecureAuthCookieOrigin(getAdminEnv().ADMIN_URL),
    sameSite: "lax" as const,
    path: "/",
  };
}

/** Lifetime of the single-use OAuth state + PKCE cookies (seconds). */
export const OAUTH_FLOW_COOKIE_MAX_AGE = 600;

export function oauthFlowCookieOptions() {
  return { ...authCookieAttributes(), maxAge: OAUTH_FLOW_COOKIE_MAX_AGE };
}

/** Expire an auth cookie with the same Path / Secure / SameSite it was set with. */
export function clearAuthCookie(response: NextResponse, name: string): void {
  response.cookies.delete({ name, ...authCookieAttributes() });
}
