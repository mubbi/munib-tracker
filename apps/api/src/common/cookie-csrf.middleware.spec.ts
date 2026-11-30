import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from "../auth/auth-cookies";
import {
  cookieCsrfProtection,
  isCookieRequestOriginAllowed,
  SESSION_COOKIE_NAMES,
} from "./cookie-csrf.middleware";

const ALLOWED = ["https://my.example.app", "http://localhost:8081"];

type Overrides = {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
};

function run(overrides: Overrides, allowedOrigins: string[] | false = ALLOWED) {
  const req = {
    method: "POST",
    path: "/api/v1/auth/delete-account",
    headers: { host: "api.example.app" },
    cookies: { [ACCESS_TOKEN_COOKIE]: "sealed" },
    ...overrides,
  } as unknown as Request;
  req.headers = { host: "api.example.app", ...overrides.headers };
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  const next = vi.fn();
  cookieCsrfProtection({ allowedOrigins })(req, res as unknown as Response, next);
  return { next, res, blocked: res.status.mock.calls.length > 0 };
}

describe("cookieCsrfProtection", () => {
  it("guards exactly the cookies that authenticate a session", () => {
    expect([...SESSION_COOKIE_NAMES].sort()).toEqual(
      [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE].sort(),
    );
  });

  it.each([
    ["an unrelated site", { origin: "https://evil.example" }],
    ["a sibling subdomain that is not allowlisted", { origin: "https://blog.example.app" }],
    ["a scheme downgrade of an allowed origin", { origin: "http://my.example.app" }],
    ["an opaque origin", { origin: "null" }],
    ["a malformed origin", { origin: "not a url" }],
    ["a cross-site fetch without Origin", { "sec-fetch-site": "cross-site" }],
    ["a same-site (other subdomain) request without Origin", { "sec-fetch-site": "same-site" }],
  ])("blocks a cookie-authenticated POST from %s", (_label, headers) => {
    const { next, res, blocked } = run({ headers });
    expect(blocked).toBe(true);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it.each([
    ["an allowlisted origin", { origin: "https://my.example.app" }],
    ["an allowlisted origin in another case", { origin: "HTTPS://MY.EXAMPLE.APP" }],
    ["the API's own origin", { origin: "https://api.example.app" }],
    ["a same-origin request without Origin", { "sec-fetch-site": "same-origin" }],
    ["a non-browser client (no Origin, no Fetch Metadata)", {}],
  ])("allows a cookie-authenticated POST from %s", (_label, headers) => {
    const { next, blocked } = run({ headers });
    expect(blocked).toBe(false);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("blocks the refresh cookie too (session rotation / logout)", () => {
    const { blocked } = run({
      path: "/api/v1/auth/refresh",
      cookies: { [REFRESH_TOKEN_COOKIE]: "sealed" },
      headers: { origin: "https://evil.example" },
    });
    expect(blocked).toBe(true);
  });

  it.each(["PUT", "PATCH", "DELETE"])("covers %s as well as POST", (method) => {
    expect(run({ method, headers: { origin: "https://evil.example" } }).blocked).toBe(true);
  });

  it.each(["GET", "HEAD", "OPTIONS"])("never blocks safe method %s", (method) => {
    expect(run({ method, headers: { origin: "https://evil.example" } }).blocked).toBe(false);
  });

  it("leaves bearer-token requests alone, whatever their origin", () => {
    const { blocked } = run({
      headers: { origin: "https://evil.example", authorization: "Bearer real.jwt.token" },
    });
    expect(blocked).toBe(false);
  });

  it('does not treat the web client\'s "cookie" bearer marker as a credential', () => {
    const { blocked } = run({
      headers: { origin: "https://evil.example", authorization: "Bearer cookie" },
    });
    expect(blocked).toBe(true);
  });

  it("ignores requests that carry no session cookie", () => {
    const { blocked } = run({ cookies: {}, headers: { origin: "https://evil.example" } });
    expect(blocked).toBe(false);
  });

  it("keeps Apple's cross-site form_post callback working", () => {
    const { blocked } = run({
      path: "/api/v1/auth/apple/oauth/callback",
      headers: { origin: "https://appleid.apple.com" },
    });
    expect(blocked).toBe(false);
  });

  it("blocks every foreign origin when no CORS allowlist is configured", () => {
    expect(run({ headers: { origin: "https://my.example.app" } }, false).blocked).toBe(true);
    expect(run({ headers: { origin: "https://api.example.app" } }, false).blocked).toBe(false);
  });

  describe("edge cases", () => {
    it("treats Sec-Fetch-Site: none (typed URL / bookmark) as a trusted navigation", () => {
      expect(run({ headers: { "sec-fetch-site": "none" } }).blocked).toBe(false);
    });

    it("reads Fetch Metadata case-insensitively", () => {
      expect(run({ headers: { "sec-fetch-site": "SAME-ORIGIN" } }).blocked).toBe(false);
      expect(run({ headers: { "sec-fetch-site": "Cross-Site" } }).blocked).toBe(true);
    });

    it("prefers Origin over Sec-Fetch-Site when both are present", () => {
      // A same-origin claim in Fetch Metadata cannot rescue a foreign Origin...
      expect(
        run({ headers: { origin: "https://evil.example", "sec-fetch-site": "same-origin" } })
          .blocked,
      ).toBe(true);
      // ...and an allowlisted Origin is not overruled by a cross-site claim.
      expect(
        run({ headers: { origin: "https://my.example.app", "sec-fetch-site": "cross-site" } })
          .blocked,
      ).toBe(false);
    });

    it("falls back to Sec-Fetch-Site when the Origin header is blank", () => {
      expect(run({ headers: { origin: "   ", "sec-fetch-site": "cross-site" } }).blocked).toBe(
        true,
      );
      expect(run({ headers: { origin: "   " } }).blocked).toBe(false);
    });

    it("uses the first value of a repeated header", () => {
      const allowed = isCookieRequestOriginAllowed(
        {
          headers: {
            host: "api.example.app",
            origin: ["https://evil.example", "https://my.example.app"],
          },
        } as unknown as Request,
        { allowedOrigins: ALLOWED },
      );
      expect(allowed).toBe(false);
    });

    it("does not treat an Origin on the API host as same-origin when Host is missing", () => {
      const req = {
        headers: { origin: "https://api.example.app" },
      } as unknown as Request;
      expect(isCookieRequestOriginAllowed(req, { allowedOrigins: ALLOWED })).toBe(false);
      expect(
        isCookieRequestOriginAllowed(req, { allowedOrigins: ["https://api.example.app"] }),
      ).toBe(true);
    });

    it("compares the port as part of the same-host check", () => {
      expect(run({ headers: { origin: "https://api.example.app:8443" } }).blocked).toBe(true);
    });

    it("never matches a malformed allowlist entry", () => {
      expect(
        run({ headers: { origin: "https://my.example.app" } }, ["not a url", "https://other.app"])
          .blocked,
      ).toBe(true);
    });

    it("ignores the path of an allowlist entry (origins only)", () => {
      expect(
        run({ headers: { origin: "https://my.example.app" } }, ["https://my.example.app/app/"])
          .blocked,
      ).toBe(false);
    });

    it.each([
      ["an empty bearer", "Bearer "],
      ["a blank bearer", "Bearer    "],
      ["a Basic credential", "Basic dXNlcjpwYXNz"],
      ["a lower-case scheme", "bearer real.jwt.token"],
    ])("still checks the origin when the Authorization header carries %s", (_label, value) => {
      expect(
        run({ headers: { origin: "https://evil.example", authorization: value } }).blocked,
      ).toBe(true);
    });

    it("ignores blank or non-string session cookies", () => {
      const variants: Record<string, string>[] = [
        { [ACCESS_TOKEN_COOKIE]: "   " },
        { [ACCESS_TOKEN_COOKIE]: 42 as unknown as string },
        { unrelated_cookie: "value" },
      ];
      for (const cookies of variants) {
        expect(run({ cookies, headers: { origin: "https://evil.example" } }).blocked).toBe(false);
      }
    });

    it("ignores a request whose cookies were never parsed", () => {
      expect(
        run({
          cookies: undefined as unknown as Record<string, string>,
          headers: { origin: "https://evil.example" },
        }).blocked,
      ).toBe(false);
    });

    it("exempts the Apple callback with a trailing slash too", () => {
      expect(
        run({
          path: "/api/v1/auth/apple/oauth/callback/",
          headers: { origin: "https://appleid.apple.com" },
        }).blocked,
      ).toBe(false);
    });

    it.each([
      "/api/v1/auth/apple/oauth/session",
      "/api/v1/auth/apple/oauth/callback/extra",
      "/api/v1/auth/apple/oauth",
    ])("does not extend the Apple exemption to %s", (path) => {
      expect(run({ path, headers: { origin: "https://appleid.apple.com" } }).blocked).toBe(true);
    });

    it("answers a blocked request with a fixed 403 body", () => {
      const { res } = run({ headers: { origin: "https://evil.example" } });
      expect(res.json).toHaveBeenCalledWith({
        statusCode: 403,
        message: "Cross-origin request blocked",
        error: "Forbidden",
      });
    });

    it("treats a lower-case method like its upper-case form", () => {
      expect(run({ method: "get", headers: { origin: "https://evil.example" } }).blocked).toBe(
        false,
      );
      expect(run({ method: "post", headers: { origin: "https://evil.example" } }).blocked).toBe(
        true,
      );
    });
  });
});
