/**
 * The Google OAuth routes (`app/api/auth/signin` + `app/api/auth/callback/google`)
 * and the helpers they use. Lives under lib/ because the admin Vitest config only
 * collects `lib/**` tests.
 */
import { ADMIN_AUDIT_NO_ROLE, type AdminUser } from "@munib-tracker/db/schema";
import { DrizzleQueryError } from "drizzle-orm";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callbackGET, HEAD as callbackHEAD } from "@/app/api/auth/callback/google/route";
import { GET as signinGET, HEAD as signinHEAD } from "@/app/api/auth/signin/route";
import { writeAuditLog } from "@/lib/audit";
import {
  buildGoogleSignInUrl,
  exchangeGoogleCode,
  fetchGoogleProfile,
  getGoogleRedirectUri,
} from "@/lib/auth/google";
import { isPlausibleGoogleAuthCode } from "@/lib/auth/oauth-code";
import { createOAuthState, STATE_COOKIE, verifyOAuthState } from "@/lib/auth/oauth-state";
import { PKCE_COOKIE, pkceChallengeS256 } from "@/lib/auth/pkce";
import { createAdminSession, lookupAdminByEmail, SESSION_COOKIE } from "@/lib/auth/session";

const SECRET = "oauth-tests-secret-0123456789abcdefghij";
const ADMIN_URL = "https://admin.example.com";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CODE = "4/0AeaYSHB-plausible-google-code";

const env = vi.hoisted(() => ({ configured: true, adminUrl: "https://admin.example.com/" }));

vi.mock("@/lib/env", () => ({
  isAuthConfigured: () => env.configured,
  getAdminEnv: () => ({ ADMIN_URL: env.adminUrl }),
  requireAdminEnv: () => ({
    ADMIN_SESSION_SECRET: "oauth-tests-secret-0123456789abcdefghij",
    GOOGLE_CLIENT_ID: " client-id.apps.googleusercontent.com ",
    GOOGLE_CLIENT_SECRET: " client-secret ",
  }),
}));
vi.mock("@/lib/audit", () => ({ writeAuditLog: vi.fn(async () => 1) }));
vi.mock("@/lib/auth/session", () => ({
  SESSION_COOKIE: "mt_admin_session",
  createAdminSession: vi.fn(async () => "session.jwt.value"),
  lookupAdminByEmail: vi.fn(async () => null),
  sessionCookieOptions: () => ({
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 604800,
  }),
}));
vi.mock("@/lib/auth/google", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/google")>();
  return {
    ...actual,
    exchangeGoogleCode: vi.fn(actual.exchangeGoogleCode),
    fetchGoogleProfile: vi.fn(actual.fetchGoogleProfile),
  };
});

const ADMIN = {
  id: 4,
  email: "ops@example.com",
  role: "ops",
  enabled: true,
} as AdminUser;

/** Callback request; `cookies` default to a matching state + valid verifier. */
async function callbackRequest(
  options: {
    query?: Record<string, string>;
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
) {
  const state = await createOAuthState();
  const query = options.query ?? { code: CODE, state };
  const cookies = options.cookies ?? { [STATE_COOKIE]: state, [PKCE_COOKIE]: VERIFIER };
  const url = new URL(`${ADMIN_URL}/api/auth/callback/google`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const cookieHeader = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new NextRequest(url, {
    headers: { ...(cookieHeader ? { cookie: cookieHeader } : {}), ...options.headers },
  });
}

/** Names of cookies the response expires (Set-Cookie with an epoch expiry). */
function clearedCookies(response: Response): string[] {
  return response.headers
    .getSetCookie()
    .filter((c) => /Expires=Thu, 01 Jan 1970/i.test(c))
    .map((c) => c.split("=")[0] ?? "");
}

function setCookie(response: Response, name: string): string | undefined {
  return response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
}

function expectSingleUseCookiesCleared(response: Response) {
  expect(clearedCookies(response)).toEqual(expect.arrayContaining([STATE_COOKIE, PKCE_COOKIE]));
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  env.configured = true;
  env.adminUrl = "https://admin.example.com/";
  vi.mocked(writeAuditLog).mockReset().mockResolvedValue(1);
  vi.mocked(lookupAdminByEmail).mockReset().mockResolvedValue(null);
  vi.mocked(createAdminSession).mockReset().mockResolvedValue("session.jwt.value");
  vi.mocked(exchangeGoogleCode).mockReset().mockResolvedValue({ accessToken: "at" });
  vi.mocked(fetchGoogleProfile).mockReset().mockResolvedValue({ email: " Ops@Example.com " });
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/auth/callback/google — rejected before any token exchange", () => {
  async function expectLoginError(request: NextRequest, code: string) {
    const response = await callbackGET(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`${ADMIN_URL}/login?error=${code}`);
    expectSingleUseCookiesCleared(response);
    expect(setCookie(response, SESSION_COOKIE)).toBeUndefined();
    expect(exchangeGoogleCode).not.toHaveBeenCalled();
  }

  it("auth not configured", async () => {
    env.configured = false;
    await expectLoginError(await callbackRequest(), "auth_not_configured");
  });

  it("missing code or state", async () => {
    const state = await createOAuthState();
    const cookies = { [STATE_COOKIE]: state, [PKCE_COOKIE]: VERIFIER };
    await expectLoginError(await callbackRequest({ query: { state }, cookies }), "invalid_oauth");
    await expectLoginError(
      await callbackRequest({ query: { code: CODE }, cookies }),
      "invalid_oauth",
    );
  });

  it("no state cookie, or a state that differs from the cookie", async () => {
    const state = await createOAuthState();
    await expectLoginError(
      await callbackRequest({ query: { code: CODE, state }, cookies: { [PKCE_COOKIE]: VERIFIER } }),
      "invalid_oauth",
    );
    const other = await createOAuthState();
    await expectLoginError(
      await callbackRequest({
        query: { code: CODE, state: `${other}x` },
        cookies: { [STATE_COOKIE]: other, [PKCE_COOKIE]: VERIFIER },
      }),
      "invalid_oauth",
    );
  });

  it("a placeholder authorization code", async () => {
    const state = await createOAuthState();
    const cookies = { [STATE_COOKIE]: state, [PKCE_COOKIE]: VERIFIER };
    await expectLoginError(
      await callbackRequest({ query: { code: "fake_code", state }, cookies }),
      "invalid_oauth",
    );
    await expectLoginError(
      await callbackRequest({ query: { code: "short", state }, cookies }),
      "invalid_oauth",
    );
  });

  it("a missing or malformed PKCE verifier cookie", async () => {
    const state = await createOAuthState();
    await expectLoginError(
      await callbackRequest({ query: { code: CODE, state }, cookies: { [STATE_COOKIE]: state } }),
      "invalid_oauth",
    );
    await expectLoginError(
      await callbackRequest({
        query: { code: CODE, state },
        cookies: { [STATE_COOKIE]: state, [PKCE_COOKIE]: "too-short" },
      }),
      "invalid_oauth",
    );
  });

  it("a state that matches its cookie but is not a valid signed state JWT", async () => {
    const forged = await new SignJWT({ purpose: "google_oauth" })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("10m")
      .sign(new TextEncoder().encode("attacker-secret-0123456789abcdefghijk"));
    await expectLoginError(
      await callbackRequest({
        query: { code: CODE, state: forged },
        cookies: { [STATE_COOKIE]: forged, [PKCE_COOKIE]: VERIFIER },
      }),
      "expired_oauth",
    );
  });
});

describe("GET /api/auth/callback/google — after the token exchange", () => {
  it("signs an enabled admin in: session cookie set, single-use cookies cleared, audit written", async () => {
    vi.mocked(lookupAdminByEmail).mockResolvedValue(ADMIN);
    const response = await callbackGET(
      await callbackRequest({
        // A spoofed first X-Forwarded-For hop must not reach the audit row.
        headers: {
          "x-forwarded-for": "6.6.6.6, 198.51.100.7",
          "x-real-ip": "198.51.100.7",
          "user-agent": "Browser/1",
        },
      }),
    );
    expect(response.headers.get("location")).toBe(`${ADMIN_URL}/dashboard`);
    expectSingleUseCookiesCleared(response);
    const session = setCookie(response, SESSION_COOKIE) ?? "";
    expect(session).toMatch(/^mt_admin_session=session\.jwt\.value; Path=\/;/);
    expect(session).toMatch(/; Max-Age=604800; Secure; HttpOnly; SameSite=lax$/i);
    // The verifier from the cookie redeems the code; the email is normalised before lookup.
    expect(exchangeGoogleCode).toHaveBeenCalledWith(CODE, VERIFIER);
    expect(lookupAdminByEmail).toHaveBeenCalledWith("ops@example.com");
    expect(createAdminSession).toHaveBeenCalledWith(ADMIN, {
      ipAddress: "198.51.100.7",
      userAgent: "Browser/1",
    });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "sign_in", adminUserId: 4, ipAddress: "198.51.100.7" }),
    );
  });

  it("falls back to x-real-ip when there is no x-forwarded-for", async () => {
    vi.mocked(lookupAdminByEmail).mockResolvedValue(ADMIN);
    await callbackGET(await callbackRequest({ headers: { "x-real-ip": "192.0.2.9" } }));
    expect(createAdminSession).toHaveBeenCalledWith(ADMIN, {
      ipAddress: "192.0.2.9",
      userAgent: undefined,
    });
  });

  it("denies an address that is not on the allowlist", async () => {
    const response = await callbackGET(await callbackRequest());
    expect(response.headers.get("location")).toBe(`${ADMIN_URL}/access-denied`);
    expectSingleUseCookiesCleared(response);
    expect(setCookie(response, SESSION_COOKIE)).toBeUndefined();
    expect(createAdminSession).not.toHaveBeenCalled();
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "sign_in_denied",
        adminUserId: null,
        adminRole: ADMIN_AUDIT_NO_ROLE,
        targetId: "ops@example.com",
        metadata: { reason: "not_allowlisted" },
      }),
    );
  });

  it("denies a disabled admin and records their real role", async () => {
    vi.mocked(lookupAdminByEmail).mockResolvedValue({ ...ADMIN, enabled: false });
    const response = await callbackGET(await callbackRequest());
    expect(response.headers.get("location")).toBe(`${ADMIN_URL}/access-denied`);
    expectSingleUseCookiesCleared(response);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        adminUserId: 4,
        adminRole: "ops",
        metadata: { reason: "disabled" },
      }),
    );
  });

  it("still signs in when the audit insert fails (logged only in development)", async () => {
    vi.mocked(lookupAdminByEmail).mockResolvedValue(ADMIN);
    vi.mocked(writeAuditLog).mockRejectedValue(new Error("audit down"));
    const response = await callbackGET(await callbackRequest());
    expect(response.headers.get("location")).toBe(`${ADMIN_URL}/dashboard`);
    expect(consoleError).not.toHaveBeenCalledWith(
      "[admin oauth] audit log failed:",
      expect.anything(),
    );

    vi.stubEnv("NODE_ENV", "development");
    const again = await callbackGET(await callbackRequest());
    expect(again.headers.get("location")).toBe(`${ADMIN_URL}/dashboard`);
    expect(consoleError).toHaveBeenCalledWith("[admin oauth] audit log failed:", expect.any(Error));
  });

  it("sends a Google failure back to /login with a fixed code, never the provider text", async () => {
    vi.mocked(exchangeGoogleCode).mockRejectedValue(
      new Error("Google token exchange failed: invalid_grant <script>"),
    );
    const response = await callbackGET(await callbackRequest());
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/login");
    expect([...location.searchParams.keys()]).toEqual(["error"]);
    expect(location.searchParams.get("error")).toMatch(/^[a-z_]+$/);
    expect(location.toString()).not.toMatch(/invalid_grant|script/);
    expect(setCookie(response, SESSION_COOKIE)).toBeUndefined();
    expectSingleUseCookiesCleared(response);
  });

  it.each([
    ["42P01", 'relation "admin_users" does not exist', "db_schema"],
    ["08006", "connection failure", "db_connect"],
  ])("maps database error %s to %s", async (code, message, expected) => {
    vi.mocked(lookupAdminByEmail).mockRejectedValue(
      new Error("query failed", { cause: Object.assign(new Error(message), { code }) }),
    );
    const response = await callbackGET(await callbackRequest());
    expect(response.headers.get("location")).toBe(`${ADMIN_URL}/login?error=${expected}`);
    expectSingleUseCookiesCleared(response);
    expect(consoleError).toHaveBeenCalledWith(
      "[admin oauth] database error detail:",
      expect.objectContaining({ code, classified: expected }),
    );
  });

  it("logs a non-Error rejection without crashing", async () => {
    vi.mocked(fetchGoogleProfile).mockRejectedValue("string failure");
    const response = await callbackGET(await callbackRequest());
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("error")).toMatch(/^[a-z_]+$/);
    expectSingleUseCookiesCleared(response);
    expect(consoleError).toHaveBeenCalledWith(
      "[admin oauth] callback failed:",
      "string failure",
      undefined,
    );
  });

  it("clears the state and PKCE cookies with the same Path / Secure rule they were set with", async () => {
    const response = await callbackGET(await callbackRequest());
    for (const name of [STATE_COOKIE, PKCE_COOKIE]) {
      const cleared = setCookie(response, name) ?? "";
      expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/i);
      expect(cleared).toMatch(/; Path=\/;/);
      expect(cleared).toMatch(/; Secure;/i);
      expect(cleared).toMatch(/; HttpOnly;/i);
    }
  });

  describe("failure classification", () => {
    const TOKEN = "ya29.a0AfB_byDsecretAccessTokenValue0123456789";
    const loggedText = () => JSON.stringify(consoleError.mock.calls);
    const loggedWith = (prefix: string) =>
      consoleError.mock.calls.some((call: unknown[]) => call[0] === prefix);
    const dbDetailLogged = () => loggedWith("[admin oauth] database error detail:");

    async function expectRedirectCode(expected: string) {
      const response = await callbackGET(await callbackRequest());
      expect(response.headers.get("location")).toBe(`${ADMIN_URL}/login?error=${expected}`);
      expectSingleUseCookiesCleared(response);
      expect(setCookie(response, SESSION_COOKIE)).toBeUndefined();
      return response;
    }

    it.each([
      [
        "invalid_grant from the token endpoint",
        () =>
          vi
            .mocked(exchangeGoogleCode)
            .mockRejectedValue(new Error("Google token exchange failed: invalid_grant")),
      ],
      [
        "a token response without an access token",
        () =>
          vi
            .mocked(exchangeGoogleCode)
            .mockRejectedValue(new Error("Google token response missing access_token")),
      ],
      [
        "an unverified Google email",
        () =>
          vi
            .mocked(fetchGoogleProfile)
            .mockRejectedValue(new Error("Google account email is not verified")),
      ],
      [
        "a profile without an email",
        () =>
          vi
            .mocked(fetchGoogleProfile)
            .mockRejectedValue(new Error("Google profile missing email")),
      ],
      [
        "a userinfo HTTP failure",
        () =>
          vi
            .mocked(fetchGoogleProfile)
            .mockRejectedValue(new Error("Failed to fetch Google profile")),
      ],
      [
        // Same shape as a Postgres socket error: must still be a Google failure.
        "a network failure reaching Google",
        () =>
          vi.mocked(exchangeGoogleCode).mockRejectedValue(
            new TypeError("fetch failed", {
              cause: Object.assign(new Error("connect ECONNREFUSED 142.250.1.1:443"), {
                code: "ECONNREFUSED",
                syscall: "connect",
              }),
            }),
          ),
      ],
      [
        "a TLS failure reaching Google",
        () =>
          vi.mocked(fetchGoogleProfile).mockRejectedValue(
            new TypeError("fetch failed", {
              cause: Object.assign(new Error("self signed certificate in certificate chain"), {
                code: "SELF_SIGNED_CERT_IN_CHAIN",
              }),
            }),
          ),
      ],
    ])("maps %s to oauth_failed, not a database error", async (_label, arrange) => {
      arrange();
      await expectRedirectCode("oauth_failed");
      expect(lookupAdminByEmail).not.toHaveBeenCalled();
      expect(dbDetailLogged()).toBe(false);
      expect(loggedWith("[admin oauth] callback failed:")).toBe(true);
    });

    it.each([
      [
        "a missing admin table behind a Drizzle query error",
        new DrizzleQueryError(
          "select * from admin_users where email = $1",
          ["ops@example.com"],
          Object.assign(new Error('relation "admin_users" does not exist'), {
            code: "42P01",
            severity: "ERROR",
          }),
        ),
        "db_schema",
      ],
      [
        "a refused Postgres connection behind a Drizzle query error",
        new DrizzleQueryError(
          "select * from admin_users where email = $1",
          ["ops@example.com"],
          Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432"), {
            code: "ECONNREFUSED",
            syscall: "connect",
          }),
        ),
        "db_connect",
      ],
      [
        "an unclassified Postgres error (SQLSTATE) behind a Drizzle query error",
        new DrizzleQueryError(
          "select * from admin_users where email = $1",
          ["ops@example.com"],
          Object.assign(new Error("canceling statement due to user request"), { code: "57014" }),
        ),
        "db_unavailable",
      ],
      ["an unset DATABASE_URL", new Error("DATABASE_URL is not set"), "db_connect"],
    ])("maps %s to its database code (lookup step)", async (_label, error, expected) => {
      vi.mocked(lookupAdminByEmail).mockRejectedValue(error);
      await expectRedirectCode(expected);
      expect(dbDetailLogged()).toBe(true);
      // The Drizzle message embeds the query params (the email): never logged.
      expect(loggedText()).not.toContain("ops@example.com");
      expect(loggedText()).not.toContain("Ops@Example.com");
    });

    it("maps a Postgres failure while creating the session to a database code", async () => {
      vi.mocked(lookupAdminByEmail).mockResolvedValue(ADMIN);
      vi.mocked(createAdminSession).mockRejectedValue(
        new DrizzleQueryError(
          "insert into admin_sessions ...",
          ["4", "hash"],
          Object.assign(new Error("Connection terminated unexpectedly"), {}),
        ),
      );
      await expectRedirectCode("db_connect");
    });

    it("does not call a non-database failure after the exchange a database error", async () => {
      vi.mocked(lookupAdminByEmail).mockResolvedValue(ADMIN);
      vi.mocked(createAdminSession).mockRejectedValue(new Error("ADMIN_SESSION_SECRET is not set"));
      await expectRedirectCode("oauth_failed");
      expect(dbDetailLogged()).toBe(false);
    });

    it("never logs the authorization code, tokens or the email", async () => {
      vi.mocked(exchangeGoogleCode).mockRejectedValue(
        new Error(`Google token exchange failed for ${CODE} (${TOKEN}) as ops@example.com`, {
          cause: new Error(`upstream said ${TOKEN} for Ops@Example.com`),
        }),
      );
      await expectRedirectCode("oauth_failed");
      const text = loggedText();
      expect(text).toContain("Google token exchange failed");
      expect(text).not.toContain(CODE);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(VERIFIER);
      expect(text.toLowerCase()).not.toContain("ops@example.com");
    });
  });

  it("answers HEAD probes with 204 and no cookies", () => {
    const response = callbackHEAD();
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe("GET /api/auth/signin", () => {
  it("is 503 when auth is not configured", async () => {
    env.configured = false;
    const response = await signinGET();
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "Auth is not configured" });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("redirects to Google with an S256 challenge of the verifier it stores in an HttpOnly cookie", async () => {
    vi.stubEnv("ADMIN_URL", "https://admin.example.com");
    const response = await signinGET();
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );

    const pkce = setCookie(response, PKCE_COOKIE) ?? "";
    const stateCookie = setCookie(response, STATE_COOKIE) ?? "";
    for (const cookie of [pkce, stateCookie]) {
      expect(cookie).toMatch(/; Path=\/;/);
      expect(cookie).toMatch(/; Max-Age=600; Secure; HttpOnly; SameSite=lax$/i);
    }
    const verifier = pkce.split(";")[0]?.split("=")[1] ?? "";
    const state = stateCookie.split(";")[0]?.split("=")[1] ?? "";
    expect(location.searchParams.get("code_challenge")).toBe(pkceChallengeS256(verifier));
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    // The verifier itself never appears in the URL.
    expect(location.toString()).not.toContain(verifier);
    expect(location.searchParams.get("state")).toBe(state);
    await expect(verifyOAuthState(state)).resolves.toBe(true);
  });

  it("drops Secure on a plain-http local admin URL", async () => {
    vi.stubEnv("ADMIN_URL", "http://localhost:3002");
    // Secure follows the resolved env (getAdminEnv), and only local dev may drop it.
    env.adminUrl = "http://localhost:3002";
    vi.stubEnv("NODE_ENV", "development");
    const response = await signinGET();
    expect(setCookie(response, PKCE_COOKIE)).not.toMatch(/Secure/i);
  });

  it("sets Secure when ADMIN_URL is unset and the resolved origin is the https default", async () => {
    vi.stubEnv("ADMIN_URL", undefined);
    env.adminUrl = "https://admin.example.com/";
    const response = await signinGET();
    for (const name of [STATE_COOKIE, PKCE_COOKIE]) {
      expect(setCookie(response, name)).toMatch(/; Secure;/i);
    }
  });

  it.each([
    ["loopback http outside development", "http://localhost:3002", "production"],
    ["loopback http under test", "http://127.0.0.1:3002", "test"],
    ["a LAN http origin in development", "http://192.168.1.20:3002", "development"],
    ["an https origin in development", "https://localhost:3002", "development"],
  ])("keeps Secure for %s", async (_label, adminUrl, nodeEnv) => {
    env.adminUrl = adminUrl;
    vi.stubEnv("NODE_ENV", nodeEnv);
    const response = await signinGET();
    for (const name of [STATE_COOKIE, PKCE_COOKIE]) {
      expect(setCookie(response, name)).toMatch(/; Secure;/i);
    }
  });

  it("answers HEAD probes with 204 and starts no OAuth flow", () => {
    const response = signinHEAD();
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe("OAuth helpers", () => {
  it("state JWTs verify only with the right purpose and secret", async () => {
    await expect(verifyOAuthState(await createOAuthState())).resolves.toBe(true);
    const session = await new SignJWT({ sessionId: 1 })
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode(SECRET));
    await expect(verifyOAuthState(session)).resolves.toBe(false);
    await expect(verifyOAuthState("garbage")).resolves.toBe(false);
  });

  it("state JWTs expire after 10 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
      const state = await createOAuthState();
      vi.setSystemTime(new Date("2026-03-10T12:09:59Z"));
      await expect(verifyOAuthState(state)).resolves.toBe(true);
      vi.setSystemTime(new Date("2026-03-10T12:10:01Z"));
      await expect(verifyOAuthState(state)).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects short and placeholder authorization codes", () => {
    expect(isPlausibleGoogleAuthCode(CODE)).toBe(true);
    expect(isPlausibleGoogleAuthCode("   short   ")).toBe(false);
    expect(isPlausibleGoogleAuthCode("  FAKE_CODE  ".padEnd(30, " "))).toBe(false);
  });

  it("builds the redirect URI and the sign-in URL from ADMIN_URL", () => {
    expect(getGoogleRedirectUri()).toBe(`${ADMIN_URL}/api/auth/callback/google`);
    const url = new URL(buildGoogleSignInUrl("st", "ch"));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: " client-id.apps.googleusercontent.com ",
      redirect_uri: `${ADMIN_URL}/api/auth/callback/google`,
      response_type: "code",
      scope: "openid email profile",
      access_type: "online",
      prompt: "select_account",
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
    });
  });
});

describe("exchangeGoogleCode", () => {
  // The module mock wraps the real implementation; restore it for these tests.
  beforeEach(async () => {
    const actual = await vi.importActual<typeof import("@/lib/auth/google")>("@/lib/auth/google");
    vi.mocked(exchangeGoogleCode).mockReset().mockImplementation(actual.exchangeGoogleCode);
  });

  function stubToken(body: Record<string, unknown>, status = 200) {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json(body, { status }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("redeems the code with the PKCE verifier and trimmed client credentials", async () => {
    const fetchMock = stubToken({ access_token: "ya29.token" });
    await expect(exchangeGoogleCode(CODE, VERIFIER)).resolves.toEqual({
      accessToken: "ya29.token",
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(String(init?.body));
    expect(Object.fromEntries(form)).toEqual({
      code: CODE,
      client_id: "client-id.apps.googleusercontent.com",
      client_secret: "client-secret",
      redirect_uri: `${ADMIN_URL}/api/auth/callback/google`,
      grant_type: "authorization_code",
      code_verifier: VERIFIER,
    });
  });

  it("throws on an error body, an HTTP error, or a missing access token", async () => {
    stubToken({ error: "invalid_grant", error_description: "Bad Request" }, 400);
    await expect(exchangeGoogleCode(CODE, VERIFIER)).rejects.toThrow(
      "Google token exchange failed: Bad Request",
    );
    stubToken({ error: "invalid_client" }, 200);
    await expect(exchangeGoogleCode(CODE, VERIFIER)).rejects.toThrow(
      "Google token exchange failed: invalid_client",
    );
    stubToken({}, 502);
    await expect(exchangeGoogleCode(CODE, VERIFIER)).rejects.toThrow(
      "Google token exchange failed: HTTP 502",
    );
    stubToken({});
    await expect(exchangeGoogleCode(CODE, VERIFIER)).rejects.toThrow(/missing access_token/);
  });
});

describe("fetchGoogleProfile", () => {
  beforeEach(async () => {
    const actual = await vi.importActual<typeof import("@/lib/auth/google")>("@/lib/auth/google");
    vi.mocked(fetchGoogleProfile).mockReset().mockImplementation(actual.fetchGoogleProfile);
  });

  it("accepts the string form of email_verified", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ email: "a@example.com", email_verified: "true" })),
    );
    await expect(fetchGoogleProfile("t")).resolves.toMatchObject({ email: "a@example.com" });
  });
});
