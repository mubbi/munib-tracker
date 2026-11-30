import { ADMIN_AUDIT_NO_ROLE } from "@munib-tracker/db/schema";
import { DrizzleQueryError } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { writeAuditLog } from "@/lib/audit";
import { clearAuthCookie } from "@/lib/auth/cookie-options";
import { exchangeGoogleCode, fetchGoogleProfile } from "@/lib/auth/google";
import { isPlausibleGoogleAuthCode } from "@/lib/auth/oauth-code";
import { STATE_COOKIE, verifyOAuthState } from "@/lib/auth/oauth-state";
import { isPlausiblePkceVerifier, PKCE_COOKIE } from "@/lib/auth/pkce";
import {
  createAdminSession,
  lookupAdminByEmail,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { extractPgError, identifyAdminDatabaseError } from "@/lib/db-errors";
import { getAdminEnv, isAuthConfigured } from "@/lib/env";
import { normalizeEmail } from "@/lib/utils";

/**
 * Log-safe text for an error: emails and long credential-like runs (OAuth
 * codes, access tokens, PKCE verifiers, JWTs) are redacted. A Drizzle query
 * error's message embeds the SQL params (the email), so only its class is kept.
 */
function logSafe(error: unknown): string {
  if (error instanceof DrizzleQueryError) return "DrizzleQueryError (query and params omitted)";
  const text =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error).slice(0, 500);
  return text
    .replace(/[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/[A-Za-z0-9._~+/=-]{24,}/g, "[redacted]");
}

function logOAuthFailure(error: unknown): void {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : undefined;
  console.error(
    "[admin oauth] callback failed:",
    logSafe(error),
    cause ? { cause: logSafe(cause) } : undefined,
  );
}

async function safeWriteAuditLog(input: Parameters<typeof writeAuditLog>[0]): Promise<void> {
  try {
    await writeAuditLog(input);
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.error("[admin oauth] audit log failed:", error);
    }
  }
}

/** Every callback exit is single-use: the state + PKCE cookies are always cleared. */
function finish(response: NextResponse): NextResponse {
  clearAuthCookie(response, STATE_COOKIE);
  clearAuthCookie(response, PKCE_COOKIE);
  return response;
}

function loginError(request: NextRequest, code: string): NextResponse {
  return finish(NextResponse.redirect(new URL(`/login?error=${code}`, request.url)));
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isAuthConfigured()) {
    return loginError(request, "auth_not_configured");
  }

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const storedState = request.cookies.get(STATE_COOKIE)?.value;
  const codeVerifier = request.cookies.get(PKCE_COOKIE)?.value;

  if (
    !code ||
    !state ||
    !storedState ||
    state !== storedState ||
    !isPlausibleGoogleAuthCode(code) ||
    !isPlausiblePkceVerifier(codeVerifier)
  ) {
    return loginError(request, "invalid_oauth");
  }

  const validState = await verifyOAuthState(state);
  if (!validState) {
    return loginError(request, "expired_oauth");
  }

  // Platform-set header only — the first X-Forwarded-For hop is client-controlled.
  const ipAddress = clientIpFromHeaders(request.headers);
  const userAgent = request.headers.get("user-agent") ?? undefined;

  // Which step failed decides how a failure is reported: the Google exchange
  // never yields a database code, even when its `fetch` dies with the same
  // ECONNREFUSED / TLS cause a Postgres socket would.
  let step: "google" | "admin" = "google";
  try {
    const { accessToken } = await exchangeGoogleCode(code, codeVerifier);
    const profile = await fetchGoogleProfile(accessToken);
    const email = normalizeEmail(profile.email);
    step = "admin";
    const admin = await lookupAdminByEmail(email);

    if (!admin?.enabled) {
      await safeWriteAuditLog({
        adminUserId: admin?.id ?? null,
        adminEmail: email,
        // The real role of a disabled admin; "none" for an address not on the allowlist.
        adminRole: admin?.role ?? ADMIN_AUDIT_NO_ROLE,
        action: "sign_in_denied",
        targetType: "admin_user",
        targetId: email,
        metadata: { reason: admin ? "disabled" : "not_allowlisted" },
        ipAddress,
      });
      return finish(NextResponse.redirect(new URL("/access-denied", getAdminEnv().ADMIN_URL)));
    }

    const sessionToken = await createAdminSession(admin, { ipAddress, userAgent });
    const response = finish(NextResponse.redirect(new URL("/dashboard", getAdminEnv().ADMIN_URL)));
    response.cookies.set(SESSION_COOKIE, sessionToken, sessionCookieOptions());

    await safeWriteAuditLog({
      adminUserId: admin.id,
      adminEmail: admin.email,
      adminRole: admin.role,
      action: "sign_in",
      targetType: "admin_user",
      targetId: admin.email,
      ipAddress,
    });

    return response;
  } catch (error) {
    logOAuthFailure(error);
    // Only an error positively identified as coming from the database layer
    // gets a database code; everything else is a (fixed-message) sign-in failure.
    const dbCode = step === "admin" ? identifyAdminDatabaseError(error) : null;
    if (dbCode) {
      const pg = extractPgError(error);
      console.error("[admin oauth] database error detail:", {
        code: pg?.code,
        message: pg ? logSafe(pg.message) : undefined,
        classified: dbCode,
      });
    }
    return loginError(request, dbCode ?? "oauth_failed");
  }
}

/** Ignore HEAD probes — do not exchange codes or redirect to login with oauth_failed. */
export function HEAD(): NextResponse {
  return new NextResponse(null, { status: 204 });
}
