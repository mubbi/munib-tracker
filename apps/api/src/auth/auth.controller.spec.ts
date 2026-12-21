import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { buildSession } from "../test-support/fixtures/session";
import { buildAuthUser } from "../test-support/fixtures/user";
import {
  buildRequest,
  buildResponse,
  type RequestOverrides,
  TEST_ACCESS_TOKEN,
  TEST_BEARER,
} from "../test-support/http";
import { AuthController } from "./auth.controller";
import type { AuthService } from "./auth.service";
import type { AuthOAuthService } from "./auth-oauth.service";
import { AccountClosureReason, AuthProvider } from "./dto/auth.dto";

const SESSION = buildSession();
const USER = buildAuthUser();
const CLIENT_IP = "203.0.113.7";
const CODE_DTO = { code: "c", redirectUri: "https://app.example/cb", codeVerifier: "v" };
const WEB_RESPONSE = { user: USER };

function setup() {
  const authService = {
    createGuestSession: vi.fn().mockResolvedValue(SESSION),
    createTvPairing: vi.fn().mockResolvedValue({ code: "ABCD2345" }),
    pollTvPairing: vi.fn().mockResolvedValue({ status: "pending" }),
    claimTvPairing: vi.fn().mockResolvedValue(undefined),
    completeOAuth: vi.fn().mockResolvedValue(SESSION),
    refreshSession: vi.fn().mockResolvedValue(SESSION),
    getCurrentUser: vi.fn().mockResolvedValue(USER),
    linkGuestAccount: vi.fn().mockResolvedValue(SESSION),
    revokeSession: vi.fn().mockResolvedValue(undefined),
    revokeAllSessions: vi.fn().mockResolvedValue(2),
    resetAppData: vi.fn().mockResolvedValue(undefined),
    deleteAccount: vi.fn().mockResolvedValue(undefined),
  };
  const oauth = {
    resolveAccessToken: vi.fn().mockReturnValue(TEST_ACCESS_TOKEN),
    resolveRefreshToken: vi.fn().mockReturnValue(SESSION.refreshToken),
    usesRefreshCookie: vi.fn().mockReturnValue(false),
    revokeCookieRefreshSession: vi.fn().mockResolvedValue(undefined),
    issueSessionResponse: vi.fn().mockResolvedValue(WEB_RESPONSE),
    isWebClient: vi.fn().mockReturnValue(false),
    completeGoogleNative: vi.fn().mockResolvedValue(SESSION),
    completeGoogleOauth: vi.fn().mockResolvedValue(SESSION),
    completeAppleNative: vi.fn().mockResolvedValue(SESSION),
    completeAppleOauth: vi.fn().mockResolvedValue(SESSION),
    startAppleOauthSession: vi.fn(),
    completeAppleOauthCallback: vi.fn().mockResolvedValue(undefined),
    clearAuthCookies: vi.fn(),
  };
  const controller = new AuthController(
    authService as unknown as AuthService,
    oauth as unknown as AuthOAuthService,
  );
  return {
    controller,
    authService,
    oauth,
    req: buildRequest({ ip: CLIENT_IP }),
    res: buildResponse(),
  };
}

describe("AuthController", () => {
  it.each<[string, RequestOverrides, string]>([
    [
      "socket address (X-Forwarded-For ignored without a trusted proxy)",
      { headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" }, socket: { remoteAddress: "5.5.5.5" } },
      "5.5.5.5",
    ],
    ["IPv4-mapped socket address", { socket: { remoteAddress: "::ffff:4.4.4.4" } }, "4.4.4.4"],
    ["request ip without a socket", { ip: " 5.5.5.5 " }, "5.5.5.5"],
    ["blank socket ip", { ip: "  " }, "unknown"],
    ["no ip at all", { headers: { "x-forwarded-for": "3.3.3.3" } }, "unknown"],
  ])("rate-limits guest creation by the %s", async (_label, overrides, ip) => {
    const { controller, authService } = setup();
    await controller.createGuestSession(
      { deviceId: "d" },
      buildRequest(overrides),
      buildResponse(),
    );
    expect(authService.createGuestSession).toHaveBeenCalledWith({ deviceId: "d" }, ip);
  });

  it("can't dodge the guest limit by forging X-Forwarded-For", async () => {
    const { controller, authService } = setup();
    for (const spoof of ["203.0.113.1", "203.0.113.2"]) {
      await controller.createGuestSession(
        {},
        buildRequest({
          headers: { "x-forwarded-for": `${spoof}, 10.0.0.7` },
          socket: { remoteAddress: "192.0.2.4" },
        }),
        buildResponse(),
      );
    }
    expect(authService.createGuestSession.mock.calls.map(([, ip]) => ip)).toEqual([
      "192.0.2.4",
      "192.0.2.4",
    ]);
  });

  it.each([
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
  ])("refuses a guest account to the automated client %s", async (ua) => {
    const { controller, authService, res } = setup();
    await expect(
      controller.createGuestSession(
        { deviceId: "d" },
        buildRequest({ headers: { "user-agent": ua } }),
        res,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(authService.createGuestSession).not.toHaveBeenCalled();
  });

  it.each(["okhttp/4.12.0", "Munib/124 CFNetwork/1568.200.51 Darwin/24.1.0"])(
    "creates guest sessions for the native client %s",
    async (ua) => {
      const { controller, authService, res } = setup();
      await controller.createGuestSession(
        { deviceId: "d" },
        buildRequest({ headers: { "user-agent": ua } }),
        res,
      );
      expect(authService.createGuestSession).toHaveBeenCalledOnce();
    },
  );

  it("returns guest tokens in the body to native clients", async () => {
    const { controller, oauth, req, res } = setup();
    await expect(controller.createGuestSession({ deviceId: "d" }, req, res)).resolves.toBe(SESSION);
    // Even if a native client sent the flag, it is not a web client.
    await expect(
      controller.createGuestSession({ deviceId: "d", cookieSession: true }, req, res),
    ).resolves.toBe(SESSION);
    expect(oauth.issueSessionResponse).not.toHaveBeenCalled();
  });

  it("issues a web guest session as cookies when the web client asks for it", async () => {
    const { controller, authService, oauth, req, res } = setup();
    oauth.isWebClient.mockReturnValue(true);
    await expect(
      controller.createGuestSession({ deviceId: "d", cookieSession: true }, req, res),
    ).resolves.toBe(WEB_RESPONSE);
    expect(authService.getCurrentUser).toHaveBeenCalledWith(SESSION.accessToken);
    expect(oauth.issueSessionResponse).toHaveBeenCalledWith(req, res, SESSION, USER);
  });

  it("keeps the token response for web bundles that do not ask for cookies", async () => {
    const { controller, oauth, req, res } = setup();
    oauth.isWebClient.mockReturnValue(true);
    await expect(controller.createGuestSession({ deviceId: "d" }, req, res)).resolves.toBe(SESSION);
    expect(oauth.issueSessionResponse).not.toHaveBeenCalled();
  });

  it("creates a TV pairing", async () => {
    const { controller, authService, req } = setup();
    await expect(controller.createTvPairing({}, req)).resolves.toEqual({ code: "ABCD2345" });
    expect(authService.createTvPairing).toHaveBeenCalledWith(CLIENT_IP, { pollSecret: undefined });
  });

  it("creates a TV pairing with a poll secret when the client asks for one", async () => {
    const { controller, authService, req } = setup();
    await controller.createTvPairing({ pollSecret: true }, req);
    expect(authService.createTvPairing).toHaveBeenCalledWith(CLIENT_IP, { pollSecret: true });
  });

  it("polls a TV pairing with its poll secret", async () => {
    const { controller, authService, req } = setup();
    await expect(
      controller.pollTvPairingWithSecret({ code: "abcd-2345", pollSecret: "s3cret" }, req),
    ).resolves.toEqual({ status: "pending" });
    expect(authService.pollTvPairing).toHaveBeenCalledWith("abcd-2345", CLIENT_IP, "s3cret");
  });

  it("polls a TV pairing", async () => {
    const { controller, authService, req } = setup();
    await expect(controller.pollTvPairing("abcd-2345", req)).resolves.toEqual({
      status: "pending",
    });
    // The legacy code-only route never forwards a secret.
    expect(authService.pollTvPairing).toHaveBeenCalledWith("abcd-2345", CLIENT_IP);
  });

  it("claims a TV pairing with the caller's access token", async () => {
    const { controller, authService, oauth, req } = setup();
    await controller.claimTvPairing(TEST_BEARER, { code: "ABCD2345" }, req);
    expect(oauth.resolveAccessToken).toHaveBeenCalledWith(req, TEST_BEARER);
    expect(authService.claimTvPairing).toHaveBeenCalledWith(
      TEST_ACCESS_TOKEN,
      "ABCD2345",
      CLIENT_IP,
    );
  });

  it("completes native Google sign-in", async () => {
    const { controller, oauth, req, res } = setup();
    await expect(controller.completeGoogle({ accessToken: "t" }, req, res)).resolves.toBe(SESSION);
    expect(oauth.completeGoogleNative).toHaveBeenCalledWith(req, res, { accessToken: "t" });
  });

  it("completes Google authorization-code sign-in", async () => {
    const { controller, oauth, req, res } = setup();
    await expect(controller.completeGoogleOauth(CODE_DTO, req, res)).resolves.toBe(SESSION);
    expect(oauth.completeGoogleOauth).toHaveBeenCalledWith(req, res, CODE_DTO);
  });

  it("completes native Apple sign-in", async () => {
    const { controller, oauth, req, res } = setup();
    await expect(controller.completeApple({ identityToken: "id" }, req, res)).resolves.toBe(
      SESSION,
    );
    expect(oauth.completeAppleNative).toHaveBeenCalledWith(req, res, { identityToken: "id" });
  });

  it("completes Apple authorization-code sign-in", async () => {
    const { controller, oauth, req, res } = setup();
    await expect(controller.completeAppleOauth(CODE_DTO, req, res)).resolves.toBe(SESSION);
    expect(oauth.completeAppleOauth).toHaveBeenCalledWith(req, res, CODE_DTO);
  });

  it("starts an Apple web OAuth session", () => {
    const { controller, oauth, req, res } = setup();
    const dto = { codeVerifier: "v", redirectUri: "https://x/cb", returnUrl: "https://x" };
    controller.startAppleOauthSession(dto, req, res);
    expect(oauth.startAppleOauthSession).toHaveBeenCalledWith(req, res, dto);
  });

  it("handles the Apple form_post callback", async () => {
    const { controller, oauth, req, res } = setup();
    await controller.appleOauthCallback(req, res);
    expect(oauth.completeAppleOauthCallback).toHaveBeenCalledWith(req, res);
  });

  it("completes generic OAuth with the client ip", async () => {
    const { controller, authService, req, res } = setup();
    await controller.completeOAuth(AuthProvider.Facebook, { code: "c" }, req, res);
    expect(authService.completeOAuth).toHaveBeenCalledWith(
      AuthProvider.Facebook,
      { code: "c" },
      CLIENT_IP,
    );
  });

  it("issues generic OAuth sessions through the client-appropriate response (web cookies)", async () => {
    const { controller, authService, oauth, req, res } = setup();
    await expect(
      controller.completeOAuth(AuthProvider.Facebook, { code: "c" }, req, res),
    ).resolves.toBe(WEB_RESPONSE);
    expect(authService.getCurrentUser).toHaveBeenCalledWith(SESSION.accessToken);
    expect(oauth.issueSessionResponse).toHaveBeenCalledWith(req, res, SESSION, USER);
  });

  it("signs out everywhere and clears cookies", async () => {
    const { controller, authService, oauth, req, res } = setup();
    await controller.logoutAll(TEST_BEARER, req, res);
    expect(authService.revokeAllSessions).toHaveBeenCalledWith(TEST_ACCESS_TOKEN);
    expect(oauth.clearAuthCookies).toHaveBeenCalledWith(res);
  });

  it("rotates the refresh token and issues a client-appropriate response", async () => {
    const { controller, authService, oauth, req, res } = setup();
    await expect(controller.refresh({ refreshToken: "body" }, req, res)).resolves.toBe(
      WEB_RESPONSE,
    );
    expect(oauth.resolveRefreshToken).toHaveBeenCalledWith(req, "body");
    expect(authService.refreshSession).toHaveBeenCalledWith(SESSION.refreshToken, CLIENT_IP);
    expect(oauth.issueSessionResponse).toHaveBeenCalledWith(req, res, SESSION, USER, false);
  });

  it("forces the cookie response when the refresh token came from the cookie", async () => {
    const { controller, oauth, req, res } = setup();
    oauth.usesRefreshCookie.mockReturnValueOnce(true);
    await controller.refresh({}, req, res);
    expect(oauth.issueSessionResponse).toHaveBeenCalledWith(req, res, SESSION, USER, true);
  });

  it("links a guest account and issues a client-appropriate response", async () => {
    const { controller, authService, oauth, req, res } = setup();
    const dto = { provider: AuthProvider.Google, code: "c" };
    await expect(controller.linkAccount(TEST_BEARER, dto, req, res)).resolves.toBe(WEB_RESPONSE);
    expect(authService.linkGuestAccount).toHaveBeenCalledWith(TEST_ACCESS_TOKEN, dto, CLIENT_IP);
    expect(oauth.issueSessionResponse).toHaveBeenCalledWith(req, res, SESSION, USER);
  });

  it("returns the current user", async () => {
    const { controller, authService, req } = setup();
    await expect(controller.getCurrentUser(TEST_BEARER, req)).resolves.toBe(USER);
    expect(authService.getCurrentUser).toHaveBeenCalledWith(TEST_ACCESS_TOKEN);
  });

  it("logs out by revoking the session and clearing cookies", async () => {
    const { controller, authService, oauth, req, res } = setup();
    await controller.logout(TEST_BEARER, req, res);
    expect(authService.revokeSession).toHaveBeenCalledWith(TEST_ACCESS_TOKEN);
    expect(oauth.revokeCookieRefreshSession).toHaveBeenCalledWith(req);
    expect(oauth.clearAuthCookies).toHaveBeenCalledWith(res);
  });

  it("still revokes the refresh cookie and clears cookies when the access token is dead", async () => {
    const { controller, authService, oauth, req, res } = setup();
    authService.revokeSession.mockRejectedValueOnce(new Error("Invalid or expired session"));
    await expect(controller.logout(TEST_BEARER, req, res)).rejects.toThrow("Invalid");
    expect(oauth.revokeCookieRefreshSession).toHaveBeenCalledWith(req);
    expect(oauth.clearAuthCookies).toHaveBeenCalledWith(res);
  });

  it("resets app data", async () => {
    const { controller, authService, req } = setup();
    await controller.resetAppData(TEST_BEARER, { confirmation: "RESET" }, req);
    expect(authService.resetAppData).toHaveBeenCalledWith(
      TEST_ACCESS_TOKEN,
      { confirmation: "RESET" },
      CLIENT_IP,
    );
  });

  it("deletes the account and clears cookies", async () => {
    const { controller, authService, oauth, req, res } = setup();
    const dto = { confirmation: "DELETE" as const, primaryReason: AccountClosureReason.Other };
    await controller.deleteAccount(TEST_BEARER, dto, req, res);
    expect(authService.deleteAccount).toHaveBeenCalledWith(TEST_ACCESS_TOKEN, dto, CLIENT_IP);
    expect(oauth.clearAuthCookies).toHaveBeenCalledWith(res);
  });
});
