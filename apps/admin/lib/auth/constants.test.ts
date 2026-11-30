import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isLocalAuthBypassEnabled,
  isLoopbackHostHeader,
  isSecureAuthCookieOrigin,
  requestHostHeaders,
} from "./constants";

/** A request that arrived on the local dev server. */
const LOCAL = ["localhost:3002"];

function stubDevBypass(overrides: Record<string, string | undefined> = {}) {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("ADMIN_DEV_BYPASS_AUTH", "1");
  vi.stubEnv("ADMIN_URL", "http://localhost:3002");
  for (const [key, value] of Object.entries(overrides)) {
    vi.stubEnv(key, value ?? "");
  }
}

describe("isLocalAuthBypassEnabled", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is enabled only for local next dev with the flag on", () => {
    stubDevBypass();
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(true);
    stubDevBypass({ ADMIN_DEV_BYPASS_AUTH: "true", ADMIN_URL: "http://127.0.0.1:3002" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(true);
    stubDevBypass({ ADMIN_URL: "" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(true);
  });

  it("is never enabled outside NODE_ENV=development", () => {
    stubDevBypass({ NODE_ENV: "production" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
    stubDevBypass({ NODE_ENV: "test" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
  });

  it("is never enabled on Vercel", () => {
    stubDevBypass({ VERCEL: "1" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
  });

  it("requires the explicit flag", () => {
    stubDevBypass({ ADMIN_DEV_BYPASS_AUTH: "" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
    stubDevBypass({ ADMIN_DEV_BYPASS_AUTH: "0" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
    stubDevBypass({ ADMIN_DEV_BYPASS_AUTH: "yes" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
  });

  it("refuses when ADMIN_URL points at a public host", () => {
    stubDevBypass({ ADMIN_URL: "https://admin.munibtracker.app" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
    stubDevBypass({ ADMIN_URL: "http://localhost.evil.test:3002" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
    stubDevBypass({ ADMIN_URL: "not a url" });
    expect(isLocalAuthBypassEnabled(LOCAL)).toBe(false);
  });

  it("also requires the request itself to arrive on a loopback host", () => {
    stubDevBypass();
    expect(isLocalAuthBypassEnabled(["127.0.0.1:3002"])).toBe(true);
    expect(isLocalAuthBypassEnabled(["[::1]:3002"])).toBe(true);
    // `next dev -H 0.0.0.0` reached from the LAN, or through a tunnel.
    expect(isLocalAuthBypassEnabled(["192.168.1.20:3002"])).toBe(false);
    expect(isLocalAuthBypassEnabled(["localhost:3002", "abc123.ngrok-free.app"])).toBe(false);
    expect(isLocalAuthBypassEnabled(["localhost.evil.test:3002"])).toBe(false);
    // No host information at all is not "local".
    expect(isLocalAuthBypassEnabled([])).toBe(false);
  });
});

describe("request host helpers", () => {
  it("parses Host / X-Forwarded-Host values", () => {
    expect(isLoopbackHostHeader("LOCALHOST")).toBe(true);
    expect(isLoopbackHostHeader("127.0.0.1, 10.0.0.1")).toBe(true);
    expect(isLoopbackHostHeader("admin.munibtracker.app")).toBe(false);
    expect(isLoopbackHostHeader("")).toBe(false);
    expect(isLoopbackHostHeader(null)).toBe(false);
  });

  it("collects both headers", () => {
    const headers = new Headers({ host: "localhost:3002", "x-forwarded-host": "tunnel.example" });
    expect(requestHostHeaders(headers)).toEqual(["localhost:3002", "tunnel.example"]);
    expect(requestHostHeaders(new Headers({ host: "localhost:3002" }))).toEqual(["localhost:3002"]);
  });
});

describe("isSecureAuthCookieOrigin", () => {
  it.each([
    ["https production origin", "https://admin.munibtracker.app", "production", true],
    ["https origin in development", "https://localhost:3002", "development", true],
    ["loopback http in development", "http://localhost:3002", "development", false],
    ["IPv4 loopback http in development", "http://127.0.0.1:3002", "development", false],
    ["IPv6 loopback http in development", "http://[::1]:3002", "development", false],
    ["loopback http in production", "http://localhost:3002", "production", true],
    ["loopback http under test", "http://localhost:3002", "test", true],
    ["loopback http with NODE_ENV unset", "http://localhost:3002", undefined, true],
    ["LAN http in development", "http://192.168.1.20:3002", "development", true],
    ["a public http origin in development", "http://admin.example.com", "development", true],
    ["an unparseable origin", "not a url", "development", true],
  ])("%s → Secure %s", (_label, url, nodeEnv, secure) => {
    expect(isSecureAuthCookieOrigin(url, nodeEnv)).toBe(secure);
  });
});
