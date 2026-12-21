import { Logger, UnauthorizedException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitExceededException } from "../common/durable-rate-limit";
import type { EnvironmentVariables } from "../config/env.schema";
import { buildSession } from "../test-support/fixtures/session";
import { buildAuthUser } from "../test-support/fixtures/user";
import { buildRequest, buildResponse, type RequestOverrides } from "../test-support/http";
import { buildConfig } from "../test-support/oauth";
import { APPLE_OAUTH_SESSION_COOKIE } from "./apple-oauth-session-cookie";
import type { AuthService } from "./auth.service";
import {
  ACCESS_TOKEN_COOKIE,
  openAuthCookieValue,
  REFRESH_TOKEN_COOKIE,
  sealAuthCookieValue,
} from "./auth-cookies";
import { AuthOAuthService } from "./auth-oauth.service";
import { isAuthOAuthRateLimited } from "./auth-rate-limit";
import { AuthProvider } from "./dto/auth.dto";
import {
  GoogleAccessTokenAudienceError,
  GoogleAccessTokenConfigError,
  verifyGoogleAccessToken,
} from "./google-access-token";
import type { OAuthProviderService } from "./oauth-provider.service";

vi.mock("./auth-rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-rate-limit")>()),
  isAuthOAuthRateLimited: vi.fn(),
}));

vi.mock("./google-access-token", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./google-access-token")>();
  return { ...actual, verifyGoogleAccessToken: vi.fn() };
});

const SESSION = buildSession();
const USER = buildAuthUser();
const APPLE_PROFILE = { providerAccountId: "apple-1", email: "a@b.c" };
const CODE_DTO = { code: "c", redirectUri: "https://app.example/cb", codeVerifier: "v" };
const APPLE_SESSION = {
  codeVerifier: "verifier",
  redirectUri: "https://api.example/cb",
  returnUrl: "https://app.example/login?x=1",
};
const APPLE_SESSION_COOKIE = sealAuthCookieValue(JSON.stringify(APPLE_SESSION));
const JSON_REQUEST = { headers: { "content-type": "application/json; charset=utf-8" } };

function setup(env: Partial<EnvironmentVariables> = {}) {
  const authService = {
    completeOAuthFromProfile: vi.fn().mockResolvedValue(SESSION),
    completeOAuth: vi.fn().mockResolvedValue(SESSION),
    getCurrentUser: vi.fn().mockResolvedValue(USER),
    revokeSessionByRefreshToken: vi.fn().mockResolvedValue(undefined),
  };
  const oauthProvider = { exchange: vi.fn().mockResolvedValue({ ...APPLE_PROFILE }) };
  const service = new AuthOAuthService(
    authService as unknown as AuthService,
    oauthProvider as unknown as OAuthProviderService,
    buildConfig(env),
  );
  return { service, authService, oauthProvider, res: buildResponse() };
}

/** The callback answered by redirecting back to the session's return URL with an error flag. */
function expectErrorRedirect(res: ReturnType<typeof buildResponse>) {
  expect(res.redirect).toHaveBeenCalledTimes(1);
  const [status, location] = res.redirect.mock.calls[0] as [number, string];
  expect(status).toBe(302);
  const url = new URL(location);
  expect(url.origin + url.pathname).toBe("https://app.example/login");
  expect(url.searchParams.get("apple_oauth")).toBe("error");
  // No session was issued.
  expect(res.cookie).not.toHaveBeenCalled();
}

function appleCallbackRequest(body: Record<string, unknown>, cookie = APPLE_SESSION_COOKIE) {
  return buildRequest({ body, cookies: { [APPLE_OAUTH_SESSION_COOKIE]: cookie } });
}

describe("AuthOAuthService", () => {
  beforeEach(() => {
    vi.mocked(isAuthOAuthRateLimited).mockReset().mockResolvedValue(false);
    vi.mocked(verifyGoogleAccessToken).mockReset();
  });

  describe("issueSessionResponse", () => {
    it("returns the raw session to native clients without cookies", async () => {
      const { service, res } = setup();
      await expect(service.issueSessionResponse(buildRequest(), res, SESSION, USER)).resolves.toBe(
        SESSION,
      );
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it("returns only the user to web clients", async () => {
      const { service, res } = setup();
      const req = buildRequest({ headers: { "x-munib-tracker-client": " Web " } });
      await expect(service.issueSessionResponse(req, res, SESSION, USER)).resolves.toEqual({
        user: USER,
      });
    });

    it("forces cookies when the refresh credential came from the cookie", async () => {
      const { service, res } = setup();
      await expect(
        service.issueSessionResponse(buildRequest(), res, SESSION, USER, true),
      ).resolves.toEqual({ user: USER });
      expect(res.cookie).toHaveBeenCalledTimes(2);
    });

    it("writes sealed refresh and access cookies for web clients", async () => {
      const { service, res } = setup();
      const req = buildRequest({ headers: { "x-munib-tracker-client": "web" } });
      await service.issueSessionResponse(req, res, SESSION, USER);
      const written = res.cookie.mock.calls.map(([name, value]) => [
        name,
        openAuthCookieValue(value),
      ]);
      expect(written).toEqual([
        [REFRESH_TOKEN_COOKIE, SESSION.refreshToken],
        [ACCESS_TOKEN_COOKIE, SESSION.accessToken],
      ]);
    });

    it("keeps the access cookie exactly as long as the token inside it", async () => {
      const { service, res } = setup();
      const req = buildRequest({ headers: { "x-munib-tracker-client": "web" } });
      await service.issueSessionResponse(req, res, { ...SESSION, accessTokenExpiresIn: 300 }, USER);
      const access = res.cookie.mock.calls.find(([name]) => name === ACCESS_TOKEN_COOKIE);
      expect(access?.[2]).toMatchObject({ maxAge: 300_000 });
    });
  });

  describe("OAuth rate limit Retry-After", () => {
    it("refuses with a 429 that carries the seconds to wait", async () => {
      const { service, res } = setup();
      vi.mocked(isAuthOAuthRateLimited).mockResolvedValueOnce(true);
      const error = await service
        .completeGoogleNative(buildRequest(), res, { accessToken: "tok" })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RateLimitExceededException);
      expect(error).toMatchObject({ status: 429, message: "Too many OAuth attempts" });
      // No live bucket here (the limiter is mocked): the full window is reported.
      expect((error as RateLimitExceededException).retryAfterSeconds).toBe(60 * 60);
    });
  });

  describe("OAuth rate limit", () => {
    it("responds 429 when the client is over quota", async () => {
      const { service, res } = setup();
      vi.mocked(isAuthOAuthRateLimited).mockResolvedValueOnce(true);
      await expect(
        service.completeGoogleNative(buildRequest(), res, { accessToken: "tok" }),
      ).rejects.toMatchObject({ status: 429 });
    });

    it.each<[string, RequestOverrides, string]>([
      [
        "socket address (X-Forwarded-For ignored without a trusted proxy)",
        {
          headers: { "x-forwarded-for": " 9.9.9.9 , 10.0.0.1" },
          socket: { remoteAddress: "10.0.0.9" },
        },
        "10.0.0.9",
      ],
      ["IPv4-mapped socket address", { socket: { remoteAddress: "::ffff:10.0.0.2" } }, "10.0.0.2"],
      ["request ip", { headers: { "x-forwarded-for": "8.8.8.8" }, ip: " 7.7.7.7 " }, "7.7.7.7"],
      ["blank socket ip", { headers: { "x-forwarded-for": [] as string[] }, ip: "  " }, "unknown"],
      ["no ip at all", {}, "unknown"],
    ])("keys the limit by the %s", async (_label, overrides, ip) => {
      const { service, res } = setup();
      await service.completeGoogleOauth(buildRequest(overrides), res, CODE_DTO);
      expect(isAuthOAuthRateLimited).toHaveBeenCalledWith(`ip:${ip}`);
    });
  });

  describe("completeGoogleNative", () => {
    it("completes sign-in from a verified access token", async () => {
      const { service, authService, res } = setup();
      vi.mocked(verifyGoogleAccessToken).mockResolvedValue({
        sub: "g-sub",
        email: "g@example.com",
        name: "G User",
      });
      await expect(
        service.completeGoogleNative(buildRequest(), res, { accessToken: "tok" }),
      ).resolves.toBe(SESSION);
      expect(authService.completeOAuthFromProfile).toHaveBeenCalledWith(AuthProvider.Google, {
        providerAccountId: "g-sub",
        email: "g@example.com",
        displayName: "G User",
      });
    });

    it.each([
      [
        "an audience mismatch",
        new GoogleAccessTokenAudienceError("other-client-id"),
        401,
        "Invalid Google token",
      ],
      [
        "a configuration error",
        new GoogleAccessTokenConfigError("GOOGLE_OAUTH_CLIENT_IDS is required"),
        400,
        "Google sign-in is not available right now",
      ],
      [
        "a raw fetch failure",
        new Error("getaddrinfo ENOTFOUND oauth2.googleapis.com"),
        400,
        "Google sign-in failed",
      ],
      ["a non-Error failure", "boom", 400, "Google sign-in failed"],
    ])("maps %s to HTTP %i with fixed text", async (_label, failure, status, message) => {
      const { service, res } = setup();
      vi.mocked(verifyGoogleAccessToken).mockRejectedValue(failure);
      const error = await service
        .completeGoogleNative(buildRequest(), res, { accessToken: "tok" })
        .catch((e: Error) => e);
      expect(error).toMatchObject({ status, message });
      // No env var names, client ids or provider / network text reach the caller.
      expect((error as Error).message).not.toMatch(/GOOGLE_OAUTH|other-client-id|ENOTFOUND|boom/);
    });

    it("rejects tokens that tokeninfo did not accept", async () => {
      const { service, res } = setup();
      vi.mocked(verifyGoogleAccessToken).mockResolvedValue(null);
      await expect(
        service.completeGoogleNative(buildRequest(), res, { accessToken: "tok" }),
      ).rejects.toThrow("Invalid Google token");
    });
  });

  describe("completeGoogleOauth", () => {
    it("exchanges the code and counts one OAuth attempt per request", async () => {
      const { service, authService, oauthProvider, res } = setup();
      await expect(service.completeGoogleOauth(buildRequest(), res, CODE_DTO)).resolves.toBe(
        SESSION,
      );
      expect(oauthProvider.exchange).toHaveBeenCalledWith(AuthProvider.Google, CODE_DTO);
      expect(authService.completeOAuthFromProfile).toHaveBeenCalledWith(
        AuthProvider.Google,
        APPLE_PROFILE,
      );
      // `AuthService.completeOAuth` would run the OAuth limiter a second time.
      expect(authService.completeOAuth).not.toHaveBeenCalled();
      expect(isAuthOAuthRateLimited).toHaveBeenCalledTimes(1);
    });

    it("rejects redirect URIs outside the allowlist", async () => {
      const { service, authService, oauthProvider, res } = setup({
        OAUTH_REDIRECT_URI_ALLOWLIST: "https://app.example/cb",
      });
      await expect(
        service.completeGoogleOauth(buildRequest(), res, {
          ...CODE_DTO,
          redirectUri: "https://evil.example/cb",
        }),
      ).rejects.toThrow("Invalid redirect URI");
      expect(authService.completeOAuth).not.toHaveBeenCalled();
      expect(oauthProvider.exchange).not.toHaveBeenCalled();
    });
  });

  describe("completeAppleNative", () => {
    it("exchanges the identity token with Apple", async () => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleNative(buildRequest(), res, { identityToken: "id-token" });
      expect(oauthProvider.exchange).toHaveBeenCalledWith(AuthProvider.Apple, {
        idToken: "id-token",
      });
    });

    it("forwards the raw nonce so the identity token is checked against it", async () => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleNative(buildRequest(), res, {
        identityToken: "id-token",
        nonce: " raw-nonce ",
      });
      expect(oauthProvider.exchange).toHaveBeenCalledWith(AuthProvider.Apple, {
        idToken: "id-token",
        nonce: "raw-nonce",
      });
    });

    it.each([
      ["  Jane Doe ", { ...APPLE_PROFILE, displayName: "Jane Doe" }],
      ["   ", APPLE_PROFILE],
      [undefined, APPLE_PROFILE],
    ])("applies display name %j to the profile", async (displayName, profile) => {
      const { service, authService, res } = setup();
      await service.completeAppleNative(buildRequest(), res, {
        identityToken: "id-token",
        displayName,
      });
      expect(authService.completeOAuthFromProfile).toHaveBeenCalledWith(
        AuthProvider.Apple,
        profile,
      );
    });
  });

  describe("completeAppleOauth", () => {
    it("exchanges the authorization code with PKCE", async () => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleOauth(buildRequest(), res, CODE_DTO);
      expect(oauthProvider.exchange).toHaveBeenCalledWith(AuthProvider.Apple, CODE_DTO);
    });

    it.each([
      ["Ali", { ...APPLE_PROFILE, displayName: "Ali" }],
      [undefined, APPLE_PROFILE],
    ])("applies display name %j to the profile", async (displayName, profile) => {
      const { service, authService, res } = setup();
      await service.completeAppleOauth(buildRequest(), res, { ...CODE_DTO, displayName });
      expect(authService.completeOAuthFromProfile).toHaveBeenCalledWith(
        AuthProvider.Apple,
        profile,
      );
    });
  });

  describe("startAppleOauthSession", () => {
    it("stores a trimmed PKCE session cookie", () => {
      const { service, res } = setup();
      service.startAppleOauthSession(buildRequest(JSON_REQUEST), res, {
        codeVerifier: " v ",
        redirectUri: " https://api.example/cb ",
        returnUrl: " https://app.example/login ",
      });
      expect(res.cookie).toHaveBeenCalledWith(
        APPLE_OAUTH_SESSION_COOKIE,
        expect.any(String),
        expect.any(Object),
      );
      const [, sealed] = res.cookie.mock.calls[0] as [string, string];
      expect(openAuthCookieValue(sealed)).toBe(
        JSON.stringify({
          codeVerifier: "v",
          redirectUri: "https://api.example/cb",
          returnUrl: "https://app.example/login",
        }),
      );
    });

    it("binds the authorization request's state into the sealed cookie when sent", () => {
      const { service, res } = setup();
      service.startAppleOauthSession(buildRequest(JSON_REQUEST), res, {
        codeVerifier: "v",
        redirectUri: "https://api.example/cb",
        returnUrl: "https://app.example/login",
        state: " st4te ",
      });
      const [, sealed] = res.cookie.mock.calls[0] as [string, string];
      expect(JSON.parse(openAuthCookieValue(sealed) ?? "{}")).toMatchObject({ state: "st4te" });
    });

    it.each([
      ["a cross-site HTML form (urlencoded)", "application/x-www-form-urlencoded"],
      ["text/plain", "text/plain"],
      ["no content type", undefined],
    ])("refuses %s so another site cannot plant the PKCE cookie", (_label, contentType) => {
      const { service, res } = setup();
      expect(() =>
        service.startAppleOauthSession(
          buildRequest({ headers: { "content-type": contentType } }),
          res,
          {
            codeVerifier: "attacker",
            redirectUri: "https://api.example/cb",
            returnUrl: "https://app.example/login",
          },
        ),
      ).toThrow("Content-Type must be application/json");
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it("rejects a return URL outside the allowlist", () => {
      const { service, res } = setup({ OAUTH_REDIRECT_URI_ALLOWLIST: "https://app.example/cb" });
      expect(() =>
        service.startAppleOauthSession(buildRequest(JSON_REQUEST), res, {
          codeVerifier: "v",
          redirectUri: "https://app.example/cb",
          returnUrl: "https://evil.example/login",
        }),
      ).toThrow("Invalid return URL");
    });
  });

  describe("completeAppleOauthCallback", () => {
    it.each([
      ["a blank code", { code: "  " }],
      ["a non-string code", { code: 42 }],
      ["no body", undefined],
    ])("requires an authorization code (%s)", async (_label, body) => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleOauthCallback(
        appleCallbackRequest(body as Record<string, unknown>),
        res,
      );
      expect(oauthProvider.exchange).not.toHaveBeenCalled();
      expectErrorRedirect(res);
    });

    it("is rate limited", async () => {
      const { service, oauthProvider, res } = setup();
      vi.mocked(isAuthOAuthRateLimited).mockResolvedValueOnce(true);
      await expect(
        service.completeAppleOauthCallback(appleCallbackRequest({ code: "c" }), res),
      ).rejects.toMatchObject({ status: 429 });
      expect(oauthProvider.exchange).not.toHaveBeenCalled();
    });

    it("rejects an unsealed (planted) session cookie", async () => {
      const { service, res } = setup();
      await expect(
        service.completeAppleOauthCallback(
          appleCallbackRequest({ code: "c" }, JSON.stringify(APPLE_SESSION)),
          res,
        ),
      ).rejects.toThrow("Apple sign-in session expired");
    });

    it("re-validates the return URL before redirecting", async () => {
      const { service, oauthProvider, res } = setup({
        OAUTH_REDIRECT_URI_ALLOWLIST: "https://api.example/cb,https://app.example/login",
      });
      const cookie = sealAuthCookieValue(
        JSON.stringify({ ...APPLE_SESSION, returnUrl: "https://evil.example/" }),
      );
      await expect(
        service.completeAppleOauthCallback(appleCallbackRequest({ code: "c" }, cookie), res),
      ).rejects.toThrow("Invalid return URL");
      expect(oauthProvider.exchange).not.toHaveBeenCalled();
      expect(res.redirect).not.toHaveBeenCalled();
    });

    it("rejects a missing PKCE session cookie", async () => {
      const { service, res } = setup();
      await expect(
        service.completeAppleOauthCallback(buildRequest({ body: { code: "c" } }), res),
      ).rejects.toThrow("Apple sign-in session expired");
    });

    it("clears the session cookie and exchanges the code with its PKCE values", async () => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleOauthCallback(appleCallbackRequest({ code: " c " }), res);
      expect(res.clearCookie).toHaveBeenCalledWith(APPLE_OAUTH_SESSION_COOKIE, expect.any(Object));
      expect(oauthProvider.exchange).toHaveBeenCalledWith(AuthProvider.Apple, {
        code: "c",
        redirectUri: "https://api.example/cb",
        codeVerifier: "verifier",
      });
    });

    describe("state (API-SEC-8)", () => {
      const STATEFUL_COOKIE = sealAuthCookieValue(
        JSON.stringify({ ...APPLE_SESSION, state: "expected-state" }),
      );

      it.each([
        ["a different state", { code: "c", state: "attacker-state" }],
        ["no state", { code: "c" }],
        ["a non-string state", { code: "c", state: ["expected-state"] }],
      ])("rejects a callback with %s when the session carries one", async (_label, body) => {
        const { service, oauthProvider, res } = setup();
        await service.completeAppleOauthCallback(appleCallbackRequest(body, STATEFUL_COOKIE), res);
        expect(oauthProvider.exchange).not.toHaveBeenCalled();
        expectErrorRedirect(res);
        // The one-shot session cookie is spent either way.
        expect(res.clearCookie).toHaveBeenCalledWith(
          APPLE_OAUTH_SESSION_COOKIE,
          expect.any(Object),
        );
      });

      it("completes when Apple echoes the session's state", async () => {
        const { service, oauthProvider, res } = setup();
        await service.completeAppleOauthCallback(
          appleCallbackRequest({ code: "c", state: "expected-state" }, STATEFUL_COOKIE),
          res,
        );
        expect(oauthProvider.exchange).toHaveBeenCalledTimes(1);
        expect(res.redirect).toHaveBeenCalled();
      });

      it("still completes sessions started without a state (older web bundles)", async () => {
        const { service, res } = setup();
        await service.completeAppleOauthCallback(
          appleCallbackRequest({ code: "c", state: "whatever-apple-sent" }),
          res,
        );
        expect(res.redirect).toHaveBeenCalled();
      });
    });

    it("sets auth cookies and redirects to the return URL", async () => {
      const { service, res } = setup();
      await service.completeAppleOauthCallback(appleCallbackRequest({ code: "c" }), res);
      expect(res.cookie.mock.calls.map(([name]) => name)).toEqual([
        REFRESH_TOKEN_COOKIE,
        ACCESS_TOKEN_COOKIE,
      ]);
      expect(res.redirect).toHaveBeenCalledWith(
        302,
        "https://app.example/login?x=1&apple_oauth=success",
      );
    });

    it.each([
      [
        "a first-authorization name",
        JSON.stringify({ name: { firstName: " Fatima ", lastName: "Khan" } }),
        { ...APPLE_PROFILE, displayName: "Fatima Khan" },
      ],
      ["malformed JSON", "{not-json", APPLE_PROFILE],
      ["a blank name", JSON.stringify({ name: { firstName: " " } }), APPLE_PROFILE],
      ["no name", JSON.stringify({}), APPLE_PROFILE],
      ["a non-string user field", { name: "x" }, APPLE_PROFILE],
    ])("derives the profile from an Apple user payload with %s", async (_label, user, profile) => {
      const { service, authService, res } = setup();
      await service.completeAppleOauthCallback(appleCallbackRequest({ code: "c", user }), res);
      expect(authService.completeOAuthFromProfile).toHaveBeenCalledWith(
        AuthProvider.Apple,
        profile,
      );
    });
  });

  describe("resolveAccessToken", () => {
    it("reads the bearer header", () => {
      const { service } = setup();
      expect(service.resolveAccessToken(buildRequest(), "Bearer abc")).toBe("abc");
    });
  });

  describe("refresh cookie helpers", () => {
    const cookieReq = () =>
      buildRequest({ cookies: { [REFRESH_TOKEN_COOKIE]: sealAuthCookieValue("rt") } });

    it("detects a sealed refresh cookie", () => {
      const { service } = setup();
      expect(service.usesRefreshCookie(cookieReq())).toBe(true);
      expect(service.usesRefreshCookie(buildRequest())).toBe(false);
      expect(
        service.usesRefreshCookie(buildRequest({ cookies: { [REFRESH_TOKEN_COOKIE]: "forged" } })),
      ).toBe(false);
    });

    it("revokes the cookie's session on logout", async () => {
      const { service, authService } = setup();
      await service.revokeCookieRefreshSession(cookieReq());
      expect(authService.revokeSessionByRefreshToken).toHaveBeenCalledWith("rt");
    });

    it("skips revocation without a cookie and swallows revoke failures", async () => {
      const { service, authService } = setup();
      await service.revokeCookieRefreshSession(buildRequest());
      expect(authService.revokeSessionByRefreshToken).not.toHaveBeenCalled();
      authService.revokeSessionByRefreshToken.mockRejectedValueOnce(new Error("db down"));
      await expect(service.revokeCookieRefreshSession(cookieReq())).resolves.toBeUndefined();
    });
  });

  describe("resolveRefreshToken", () => {
    it("prefers the sealed refresh cookie over the body token", () => {
      const { service } = setup();
      const req = buildRequest({
        cookies: { [REFRESH_TOKEN_COOKIE]: sealAuthCookieValue("from-cookie") },
      });
      expect(service.resolveRefreshToken(req, "from-body")).toBe("from-cookie");
    });

    it("falls back to a trimmed body token", () => {
      const { service } = setup();
      expect(service.resolveRefreshToken(buildRequest(), "  from-body ")).toBe("from-body");
    });

    it.each([["   "], [undefined]])("rejects when there is no token (body %j)", (body) => {
      const { service } = setup();
      expect(() => service.resolveRefreshToken(buildRequest(), body)).toThrow(
        UnauthorizedException,
      );
    });
  });

  describe("clearAuthCookies", () => {
    it("clears the access and refresh cookies", () => {
      const { service, res } = setup();
      service.clearAuthCookies(res);
      expect(res.clearCookie.mock.calls.map(([name]) => name)).toEqual([
        ACCESS_TOKEN_COOKIE,
        REFRESH_TOKEN_COOKIE,
      ]);
    });
  });

  describe("form_post callback edge cases (API-SEC-8)", () => {
    const STATEFUL_COOKIE = sealAuthCookieValue(
      JSON.stringify({ ...APPLE_SESSION, state: "expected-state" }),
    );

    it("accepts the session's state with surrounding whitespace", async () => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleOauthCallback(
        appleCallbackRequest({ code: "c", state: "  expected-state  " }, STATEFUL_COOKIE),
        res,
      );
      expect(oauthProvider.exchange).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["a blank state", "   "],
      ["a prefix of the state", "expected"],
      ["a longer state", "expected-state-x"],
    ])("rejects %s without echoing it", async (_label, state) => {
      const { service, oauthProvider, res } = setup();
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      await service.completeAppleOauthCallback(
        appleCallbackRequest({ code: "c", state }, STATEFUL_COOKIE),
        res,
      );
      expect(oauthProvider.exchange).not.toHaveBeenCalled();
      expectErrorRedirect(res);
      const [, location] = res.redirect.mock.calls[0] as [number, string];
      expect(location).not.toContain("expected-state");
      expect(warn.mock.calls.join("\n")).not.toContain("expected-state");
      warn.mockRestore();
    });

    it("re-validates the stored redirect URI against the current allowlist", async () => {
      const { service, oauthProvider, res } = setup({
        OAUTH_REDIRECT_URI_ALLOWLIST: "https://app.example/login",
      });
      await service.completeAppleOauthCallback(appleCallbackRequest({ code: "c" }), res);
      expect(oauthProvider.exchange).not.toHaveBeenCalled();
      expectErrorRedirect(res);
    });

    it("spends the session cookie and sets no auth cookies when the exchange fails", async () => {
      const { service, oauthProvider, authService, res } = setup();
      oauthProvider.exchange.mockRejectedValueOnce(
        new UnauthorizedException("Apple sign-in failed"),
      );

      await service.completeAppleOauthCallback(appleCallbackRequest({ code: "c" }), res);

      expect(res.clearCookie).toHaveBeenCalledWith(APPLE_OAUTH_SESSION_COOKIE, expect.any(Object));
      expect(authService.completeOAuthFromProfile).not.toHaveBeenCalled();
      expectErrorRedirect(res);
    });

    it("never forwards a state or nonce from the form body to the provider", async () => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleOauthCallback(
        appleCallbackRequest({ code: "c", state: "s", nonce: "n", codeVerifier: "attacker" }),
        res,
      );
      expect(oauthProvider.exchange).toHaveBeenCalledWith(AuthProvider.Apple, {
        code: "c",
        redirectUri: APPLE_SESSION.redirectUri,
        codeVerifier: APPLE_SESSION.codeVerifier,
      });
    });
  });

  describe("Apple session start edge cases", () => {
    it("accepts a JSON content type in any case", () => {
      const { service, res } = setup();
      service.startAppleOauthSession(
        buildRequest({ headers: { "content-type": "Application/JSON" } }),
        res,
        {
          codeVerifier: "v",
          redirectUri: "https://api.example/cb",
          returnUrl: "https://app.example/login",
        },
      );
      expect(res.cookie).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["a JSON-like suffix type", "application/json-patch+json"],
      ["a repeated header", ["application/json"]],
    ])("refuses %s", (_label, contentType) => {
      const { service, res } = setup();
      expect(() =>
        service.startAppleOauthSession(
          buildRequest({ headers: { "content-type": contentType } }),
          res,
          {
            codeVerifier: "v",
            redirectUri: "https://api.example/cb",
            returnUrl: "https://app.example/login",
          },
        ),
      ).toThrow("Content-Type must be application/json");
      expect(res.cookie).not.toHaveBeenCalled();
    });

    it("omits a blank state from the sealed cookie", () => {
      const { service, res } = setup();
      service.startAppleOauthSession(buildRequest(JSON_REQUEST), res, {
        codeVerifier: "v",
        redirectUri: "https://api.example/cb",
        returnUrl: "https://app.example/login",
        state: "   ",
      });
      const [, sealed] = res.cookie.mock.calls[0] as [string, string];
      expect(JSON.parse(openAuthCookieValue(sealed) ?? "{}")).not.toHaveProperty("state");
    });

    it("rejects a redirect URI outside the allowlist before setting a cookie", () => {
      const { service, res } = setup({ OAUTH_REDIRECT_URI_ALLOWLIST: "https://app.example/login" });
      expect(() =>
        service.startAppleOauthSession(buildRequest(JSON_REQUEST), res, {
          codeVerifier: "v",
          redirectUri: "https://evil.example/cb",
          returnUrl: "https://app.example/login",
        }),
      ).toThrow("Invalid redirect URI");
      expect(res.cookie).not.toHaveBeenCalled();
    });
  });

  describe("native Apple nonce forwarding", () => {
    it("omits a blank nonce", async () => {
      const { service, oauthProvider, res } = setup();
      await service.completeAppleNative(buildRequest(), res, {
        identityToken: "id-token",
        nonce: "   ",
      });
      expect(oauthProvider.exchange).toHaveBeenCalledWith(AuthProvider.Apple, {
        idToken: "id-token",
      });
    });

    it("lets a nonce mismatch from the provider reach the caller as a 401", async () => {
      const { service, oauthProvider, authService, res } = setup();
      oauthProvider.exchange.mockRejectedValueOnce(
        new UnauthorizedException("Apple id_token nonce mismatch"),
      );
      await expect(
        service.completeAppleNative(buildRequest(), res, {
          identityToken: "id-token",
          nonce: "n",
        }),
      ).rejects.toMatchObject({ status: 401 });
      expect(authService.completeOAuthFromProfile).not.toHaveBeenCalled();
      expect(res.cookie).not.toHaveBeenCalled();
    });
  });
});
