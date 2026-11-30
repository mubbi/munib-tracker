import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiBaseUrlMissingError,
  DEV_API_BASE_URL,
  getApiBaseUrl,
  resolveApiUrl,
} from "./api-base-url";
import { isApiOriginUrl } from "./mutator";

afterEach(() => {
  vi.unstubAllEnvs();
});

function setEnv(env: { next?: string; expo?: string; nodeEnv?: string }) {
  vi.stubEnv("NEXT_PUBLIC_API_URL", env.next ?? "");
  vi.stubEnv("EXPO_PUBLIC_API_URL", env.expo ?? "");
  if (env.nodeEnv) vi.stubEnv("NODE_ENV", env.nodeEnv);
}

describe("getApiBaseUrl", () => {
  it("prefers NEXT_PUBLIC_API_URL, then EXPO_PUBLIC_API_URL (trimmed)", () => {
    setEnv({ next: " https://next.example/api/v1 ", expo: "https://expo.example/api/v1" });
    expect(getApiBaseUrl()).toBe("https://next.example/api/v1");
    setEnv({ expo: "https://expo.example/api/v1\n" });
    expect(getApiBaseUrl()).toBe("https://expo.example/api/v1");
  });

  it.each(["development", "test"])("falls back to the local API when NODE_ENV=%s", (nodeEnv) => {
    setEnv({ nodeEnv });
    expect(getApiBaseUrl()).toBe(DEV_API_BASE_URL);
  });

  it("refuses the localhost fallback in a production build", () => {
    setEnv({ nodeEnv: "production" });
    expect(() => getApiBaseUrl()).toThrow(ApiBaseUrlMissingError);
    expect(() => getApiBaseUrl()).toThrow(/EXPO_PUBLIC_API_URL/);
    // Whitespace-only is as missing as unset.
    setEnv({ expo: "   ", nodeEnv: "production" });
    expect(() => getApiBaseUrl()).toThrow(ApiBaseUrlMissingError);
  });

  it("uses the configured URL in production", () => {
    setEnv({ expo: "https://api.munibtracker.app/api/v1", nodeEnv: "production" });
    expect(resolveApiUrl("/api/v1/auth/me")).toBe("https://api.munibtracker.app/api/v1/auth/me");
  });

  it("treats absolute URLs as foreign when the base is not configured in production", () => {
    setEnv({ nodeEnv: "production" });
    expect(isApiOriginUrl("https://api.munibtracker.app/api/v1/x")).toBe(false);
    // Relative paths never resolve to a host, so they still fail loudly at request time.
    expect(() => resolveApiUrl("/auth/me")).toThrow(ApiBaseUrlMissingError);
  });
});
