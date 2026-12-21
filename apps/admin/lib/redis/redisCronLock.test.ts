import { afterEach, describe, expect, it, vi } from "vitest";
import { appVersionConfigCacheKey, invalidateApiAppVersionCache } from "./redisCronLock";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("API app-version cache key", () => {
  it("matches the API's `mt:<prefix>:app_ver:cfg:<platform>` key", () => {
    vi.stubEnv("REDIS_KEY_PREFIX", "production");
    expect(appVersionConfigCacheKey("ios")).toBe("mt:production:app_ver:cfg:ios");
  });

  it("falls back to NODE_ENV for the namespace like the API", () => {
    vi.stubEnv("REDIS_KEY_PREFIX", "");
    vi.stubEnv("NODE_ENV", "staging");
    expect(appVersionConfigCacheKey("android")).toBe("mt:staging:app_ver:cfg:android");
  });

  it("is a no-op without a Redis connection", async () => {
    vi.stubEnv("REDIS_URL", "");
    await expect(invalidateApiAppVersionCache("ios")).resolves.toBe(false);
  });
});
