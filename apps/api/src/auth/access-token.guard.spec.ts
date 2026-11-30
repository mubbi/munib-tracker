import { type ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { buildMockAuthService } from "../test-support/auth";
import { buildRequest, TEST_ACCESS_TOKEN, TEST_BEARER } from "../test-support/http";
import { AccessTokenGuard } from "./access-token.guard";
import { ACCESS_TOKEN_COOKIE, sealAuthCookieValue } from "./auth-cookies";

function contextFor(overrides: Parameters<typeof buildRequest>[0]): ExecutionContext {
  const req = buildRequest(overrides);
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

describe("AccessTokenGuard", () => {
  it("lets a request with a valid bearer token through", async () => {
    const auth = buildMockAuthService();
    const guard = new AccessTokenGuard(auth.asService());
    await expect(
      guard.canActivate(contextFor({ headers: { authorization: TEST_BEARER } })),
    ).resolves.toBe(true);
    expect(auth.getCurrentUser).toHaveBeenCalledWith(TEST_ACCESS_TOKEN);
  });

  it("accepts the sealed access cookie of a web session", async () => {
    const auth = buildMockAuthService();
    const guard = new AccessTokenGuard(auth.asService());
    await guard.canActivate(
      contextFor({ cookies: { [ACCESS_TOKEN_COOKIE]: sealAuthCookieValue("cookie-jwt") } }),
    );
    expect(auth.getCurrentUser).toHaveBeenCalledWith("cookie-jwt");
  });

  it("rejects a request without credentials before anything else runs", async () => {
    const auth = buildMockAuthService();
    const guard = new AccessTokenGuard(auth.asService());
    await expect(guard.canActivate(contextFor({}))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(auth.getCurrentUser).not.toHaveBeenCalled();
  });

  it("rejects a revoked or expired session", async () => {
    const auth = buildMockAuthService();
    auth.getCurrentUser = vi.fn().mockRejectedValue(new UnauthorizedException("Invalid session"));
    const guard = new AccessTokenGuard({
      getCurrentUser: auth.getCurrentUser,
    } as never);
    await expect(
      guard.canActivate(contextFor({ headers: { authorization: TEST_BEARER } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
