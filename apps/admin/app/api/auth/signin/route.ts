import { NextResponse } from "next/server";
import { oauthFlowCookieOptions } from "@/lib/auth/cookie-options";
import { buildGoogleSignInUrl } from "@/lib/auth/google";
import { createOAuthState, STATE_COOKIE } from "@/lib/auth/oauth-state";
import { createPkceVerifier, PKCE_COOKIE, pkceChallengeS256 } from "@/lib/auth/pkce";
import { isAuthConfigured } from "@/lib/env";

export async function GET(): Promise<NextResponse> {
  if (!isAuthConfigured()) {
    return NextResponse.json({ error: "Auth is not configured" }, { status: 503 });
  }
  const state = await createOAuthState();
  const verifier = createPkceVerifier();
  const url = buildGoogleSignInUrl(state, pkceChallengeS256(verifier));
  const response = NextResponse.redirect(url);
  const cookie = oauthFlowCookieOptions();
  response.cookies.set(STATE_COOKIE, state, cookie);
  response.cookies.set(PKCE_COOKIE, verifier, cookie);
  return response;
}

/** Ignore HEAD probes (scanners) — do not start OAuth or set state cookies. */
export function HEAD(): NextResponse {
  return new NextResponse(null, { status: 204 });
}
