import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiBaseUrlMissingError,
  DEV_API_BASE_URL,
  getApiBaseUrl,
  resolveApiUrl,
} from "./api-base-url";

afterEach(() => {
  vi.unstubAllEnvs();
});

function setBase(expo: string, nodeEnv = "test") {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "");
  vi.stubEnv("EXPO_PUBLIC_API_URL", expo);
  vi.stubEnv("NODE_ENV", nodeEnv);
}

describe("resolveApiUrl", () => {
  it("returns absolute http(s) URLs unchanged, even in production without a base", () => {
    setBase("", "production");
    expect(resolveApiUrl("https://cdn.example/a.json")).toBe("https://cdn.example/a.json");
    expect(resolveApiUrl("HTTP://Example.com/x")).toBe("HTTP://Example.com/x");
  });

  it("adds a leading slash to bare paths", () => {
    setBase("https://api.example/api/v1");
    expect(resolveApiUrl("auth/me")).toBe("https://api.example/api/v1/auth/me");
  });

  it("maps the bare /api/v1 prefix to the base itself", () => {
    setBase("https://api.example/api/v1");
    expect(resolveApiUrl("/api/v1")).toBe("https://api.example/api/v1");
    expect(resolveApiUrl("/")).toBe("https://api.example/api/v1");
  });

  it("ignores a trailing slash on the base", () => {
    setBase("https://api.example/api/v1/");
    expect(resolveApiUrl("/api/v1/sync")).toBe("https://api.example/api/v1/sync");
  });

  it("keeps an /api/v1 path when the base has no /api/v1 suffix", () => {
    setBase("https://api.example");
    expect(resolveApiUrl("/api/v1/sync")).toBe("https://api.example/api/v1/sync");
  });

  it("only strips a whole /api/v1 segment", () => {
    setBase("https://api.example/api/v1");
    expect(resolveApiUrl("/api/v10/x")).toBe("https://api.example/api/v1/api/v10/x");
  });
});

describe("getApiBaseUrl without a process object", () => {
  it("falls back to the local API (non-Node runtimes have no env to read)", () => {
    const g = globalThis as { process?: unknown };
    const saved = g.process;
    let base: string;
    try {
      g.process = undefined;
      base = getApiBaseUrl();
    } finally {
      g.process = saved;
    }
    expect(base).toBe(DEV_API_BASE_URL);
  });

  it("names both variables in the production error", () => {
    setBase("", "production");
    expect(() => getApiBaseUrl()).toThrow(ApiBaseUrlMissingError);
    expect(() => getApiBaseUrl()).toThrow(/NEXT_PUBLIC_API_URL/);
    try {
      getApiBaseUrl();
    } catch (error) {
      expect((error as Error).name).toBe("ApiBaseUrlMissingError");
    }
  });
});
