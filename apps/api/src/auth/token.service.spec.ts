import { UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { describe, expect, it, vi } from "vitest";
import { buildConfig } from "../test-support/oauth";
import { TokenService } from "./token.service";

const SECRET = "test-secret-value";

function setup(ttl: string | undefined = "15m") {
  const jwtService = new JwtService({ secret: SECRET });
  const service = new TokenService(jwtService, buildConfig({ JWT_ACCESS_TTL: ttl }));
  return { service, jwtService };
}

/** Encodes a JWT segment as base64url without padding. */
function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

describe("TokenService", () => {
  it("round-trips a signed HS256 access token", () => {
    const { service } = setup();
    const { token } = service.signAccessToken("user-1", "session-1");
    expect(service.verifyAccessToken(token)).toEqual({ sub: "user-1", sid: "session-1" });
  });

  it.each([
    ["15m", 900],
    ["2h", 7200],
  ])("reports the TTL for %s from the signed exp/iat claims", (ttl, seconds) => {
    const { service } = setup(ttl);
    expect(service.signAccessToken("u", "s").expiresIn).toBe(seconds);
  });

  it.each([["7d"], ["30d"], ["48h"]])("caps a misconfigured %s access TTL at 24 hours", (ttl) => {
    const { service, jwtService } = setup(ttl);
    const signed = service.signAccessToken("u", "s");
    expect(signed.expiresIn).toBe(86_400);
    const { exp, iat } = jwtService.decode(signed.token) as { exp: number; iat: number };
    expect(exp - iat).toBe(86_400);
  });

  it.each([
    ["15m", 900],
    ["2h", 7200],
    ["1d", 86_400],
    // jsonwebtoken reads a bare number string as milliseconds: "45" would sign a
    // token that expires the second it is issued, so the safe default applies.
    ["45", 900],
    ["45000", 45],
    [" 30s ", 30],
    ["soon", 900],
    [undefined, 900],
  ])("parses TTL %j as %is when the token has no exp/iat", (ttl, seconds) => {
    const { service, jwtService } = setup(ttl);
    vi.spyOn(jwtService, "sign").mockReturnValue("opaque");
    vi.spyOn(jwtService, "decode").mockReturnValue(null);
    expect(service.signAccessToken("u", "s")).toEqual({ token: "opaque", expiresIn: seconds });
  });

  it.each([
    // The classic JWT bypass: strip the signature and claim `alg: none`.
    [
      "an unsigned alg:none token",
      `${b64url({ alg: "none", typ: "JWT" })}.${b64url({ sub: "a", sid: "f" })}.`,
    ],
    [
      "a non-HS256 header",
      `${b64url({ alg: "HS512", typ: "JWT" })}.${b64url({ sub: "a", sid: "f" })}.deadbeef`,
    ],
    [
      "a different secret",
      new JwtService({ secret: "other" }).sign({ sub: "u", sid: "s" }, { algorithm: "HS256" }),
    ],
    [
      "a missing session claim",
      new JwtService({ secret: SECRET }).sign({ sub: "u" }, { algorithm: "HS256" }),
    ],
  ])("rejects %s", (_label, token) => {
    const { service } = setup();
    expect(() => service.verifyAccessToken(token)).toThrow(UnauthorizedException);
  });

  describe("access TTL cap edge cases", () => {
    it.each([
      ["exactly 24 hours in days", "1d", 86_400],
      ["exactly 24 hours in seconds", "86400s", 86_400],
      ["one second over the cap", "86401s", 86_400],
      ["one minute over the cap", "1441m", 86_400],
    ])("signs %s (%s) with a %is lifetime", (_label, ttl, seconds) => {
      const { service, jwtService } = setup(ttl);
      const signed = service.signAccessToken("u", "s");
      expect(signed.expiresIn).toBe(seconds);
      const { exp, iat } = jwtService.decode(signed.token) as { exp: number; iat: number };
      expect(exp - iat).toBe(seconds);
    });

    it("reports the capped lifetime when the token carries no exp/iat", () => {
      const { service, jwtService } = setup("30d");
      vi.spyOn(jwtService, "sign").mockReturnValue("opaque");
      vi.spyOn(jwtService, "decode").mockReturnValue(null);
      expect(service.signAccessToken("u", "s").expiresIn).toBe(86_400);
      expect(jwtService.sign).toHaveBeenCalledWith(
        { sub: "u", sid: "s" },
        { expiresIn: "86400s", algorithm: "HS256" },
      );
    });

    it("falls back to 15 minutes when no TTL is configured at all", () => {
      const jwtService = new JwtService({ secret: SECRET });
      const service = new TokenService(jwtService, buildConfig({}));
      vi.spyOn(jwtService, "sign").mockReturnValue("opaque");
      vi.spyOn(jwtService, "decode").mockReturnValue(null);
      expect(service.signAccessToken("u", "s")).toEqual({ token: "opaque", expiresIn: 900 });
    });

    it("rejects a correctly signed token that has expired", () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
        const { service } = setup("15m");
        const { token } = service.signAccessToken("u", "s");
        vi.setSystemTime(new Date("2026-01-01T00:16:00Z"));
        expect(() => service.verifyAccessToken(token)).toThrow("Invalid or expired access token");
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects a token missing the subject claim", () => {
      const { service } = setup();
      const token = new JwtService({ secret: SECRET }).sign({ sid: "s" }, { algorithm: "HS256" });
      expect(() => service.verifyAccessToken(token)).toThrow(UnauthorizedException);
    });
  });

  describe("the 24h cap holds for every format the signer (jsonwebtoken → ms) accepts", () => {
    const signedLifetime = (ttl: string | undefined) => {
      const { service, jwtService } = setup(ttl);
      const signed = service.signAccessToken("u", "s");
      const { exp, iat } = jwtService.decode(signed.token) as { exp?: number; iat: number };
      return { reported: signed.expiresIn, lifetime: exp === undefined ? Infinity : exp - iat };
    };

    it.each([
      ["years", "1y"],
      ["weeks", "2w"],
      ["long-form days", "30 days"],
      ["long-form hours", "48 hours"],
      ["fractional days", "1.5d"],
      ["mixed-case long units", "3 Weeks"],
      ["a bare number (milliseconds to ms)", "604800000"],
      ["explicit milliseconds", "90000000ms"],
    ])("caps %s (%j) at 24 hours", (_label, ttl) => {
      expect(signedLifetime(ttl)).toEqual({ reported: 86_400, lifetime: 86_400 });
    });

    it.each([
      ["fractional hours", "1.5h", 5400],
      ["long-form minutes", "20 minutes", 1200],
      ["a bare millisecond count", "3600000", 3600],
      ["explicit milliseconds", "60000ms", 60],
    ])("honours %s (%j) under the cap", (_label, ttl, seconds) => {
      expect(signedLifetime(ttl)).toEqual({ reported: seconds, lifetime: seconds });
    });

    it.each([
      ["garbage", "soon"],
      ["an empty string", ""],
      ["whitespace", "   "],
      ["a negative duration", "-1h"],
      ["zero", "0"],
      ["a sub-second bare number (45 ms)", "45"],
      ["an over-long string", `${"1".repeat(101)}`],
      ["an unknown unit", "5 fortnights"],
      ["unset", undefined],
    ])("falls back to the 15 minute default for %s", (_label, ttl) => {
      expect(signedLifetime(ttl)).toEqual({ reported: 900, lifetime: 900 });
    });

    it("never signs a token living longer than 24 hours, whatever the configured value", () => {
      for (const ttl of ["1y", "100y", "9999999999999", "52w", "365 days", "1e9", "Infinity"]) {
        const { lifetime } = signedLifetime(ttl);
        expect(lifetime).toBeGreaterThan(0);
        expect(lifetime).toBeLessThanOrEqual(86_400);
      }
    });
  });
});
