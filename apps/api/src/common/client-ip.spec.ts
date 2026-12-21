import type { Request } from "express";
import { describe, expect, it } from "vitest";
import { buildRequest, type RequestOverrides } from "../test-support/http";
import { clientIp, MAX_TRUST_PROXY_HOPS, normalizeIp, trustProxyHops } from "./client-ip";

/** Request whose Express app has `trust proxy` set (as `create-app.ts` does in production). */
function trustedRequest(overrides: RequestOverrides, hops = 1): Request {
  return Object.assign(buildRequest(overrides), {
    app: { get: (name: string) => (name === "trust proxy" ? hops : undefined) },
  });
}

describe("clientIp", () => {
  it.each([
    ["a single value", "1.2.3.4"],
    ["a proxy chain", "6.6.6.6, 1.2.3.4"],
    ["repeated headers", ["6.6.6.6", "7.7.7.7, 1.2.3.4"]],
  ])("ignores X-Forwarded-For (%s) when no proxy is trusted", (_label, header) => {
    const req = buildRequest({
      headers: { "x-forwarded-for": header },
      socket: { remoteAddress: "198.51.100.9" },
    });
    expect(clientIp(req)).toBe("198.51.100.9");
  });

  it("can't be rotated by forging X-Forwarded-For on a direct connection", () => {
    const keys = new Set(
      Array.from({ length: 20 }, (_, i) =>
        clientIp(
          buildRequest({
            headers: { "x-forwarded-for": `203.0.113.${i}` },
            socket: { remoteAddress: "198.51.100.9" },
          }),
        ),
      ),
    );
    expect([...keys]).toEqual(["198.51.100.9"]);
  });

  it.each([
    ["an IPv4-mapped IPv6 address", "::ffff:203.0.113.7", "203.0.113.7"],
    ["an upper-case mapped prefix", "::FFFF:203.0.113.7", "203.0.113.7"],
    ["plain IPv6", " 2001:db8::1 ", "2001:db8::1"],
    ["IPv6 loopback", "::1", "::1"],
  ])("normalises %s from the socket", (_label, remoteAddress, want) => {
    expect(clientIp(buildRequest({ socket: { remoteAddress } }))).toBe(want);
  });

  it("falls back to req.ip without a socket, then to unknown", () => {
    expect(clientIp(buildRequest({ ip: " 9.9.9.9 " }))).toBe("9.9.9.9");
    expect(clientIp(buildRequest({ ip: "::ffff:9.9.9.9" }))).toBe("9.9.9.9");
    expect(clientIp(buildRequest({ socket: { remoteAddress: "  " } }))).toBe("unknown");
    expect(clientIp(buildRequest({}))).toBe("unknown");
  });

  it("uses req.ip when Express trust proxy is configured (Vercel)", () => {
    const req = trustedRequest({
      headers: { "x-forwarded-for": "6.6.6.6, 1.2.3.4" },
      ip: "5.5.5.5",
      socket: { remoteAddress: "10.0.0.1" },
    });
    expect(clientIp(req)).toBe("5.5.5.5");
    expect(clientIp(trustedRequest({ ip: "  " }))).toBe("unknown");
  });
});

describe("normalizeIp", () => {
  it.each([
    [undefined, ""],
    ["  ", ""],
    ["::ffff:1.2.3.4", "1.2.3.4"],
    ["::ffff:abcd", "::ffff:abcd"],
  ])("normalises %j to %j", (value, want) => {
    expect(normalizeIp(value)).toBe(want);
  });
});

describe("trustProxyHops", () => {
  it("trusts Vercel's single edge hop", () => {
    expect(trustProxyHops({ VERCEL: "1" })).toBe(1);
  });

  it("trusts nothing on a direct (local) server", () => {
    expect(trustProxyHops({})).toBe(0);
  });

  it.each([
    ["0", { VERCEL: "1", TRUST_PROXY_HOPS: "0" }, 0],
    ["2", { TRUST_PROXY_HOPS: " 2 " }, 2],
    ["max", { TRUST_PROXY_HOPS: String(MAX_TRUST_PROXY_HOPS) }, MAX_TRUST_PROXY_HOPS],
  ])("honours an explicit TRUST_PROXY_HOPS=%s", (_label, env, want) => {
    expect(trustProxyHops(env)).toBe(want);
  });

  it.each([
    [0, { VERCEL: "1", TRUST_PROXY_HOPS: 0 }, 0],
    [3, { TRUST_PROXY_HOPS: 3 }, 3],
  ])("honours the validated numeric TRUST_PROXY_HOPS=%s", (_label, env, want) => {
    expect(trustProxyHops(env)).toBe(want);
  });

  it.each([[11], [-1], [1.5], [Number.NaN]])(
    "never widens trust for an out-of-range number %s",
    (value) => {
      expect(trustProxyHops({ TRUST_PROXY_HOPS: value })).toBe(0);
      expect(trustProxyHops({ TRUST_PROXY_HOPS: value, VERCEL: "1" })).toBe(1);
    },
  );

  it.each([
    ["non-numeric", "yes"],
    ["fractional", "1.5"],
    ["negative", "-1"],
    ["too deep", String(MAX_TRUST_PROXY_HOPS + 1)],
  ])("ignores a %s TRUST_PROXY_HOPS", (_label, value) => {
    expect(trustProxyHops({ TRUST_PROXY_HOPS: value })).toBe(0);
    expect(trustProxyHops({ TRUST_PROXY_HOPS: value, VERCEL: "1" })).toBe(1);
  });
});
