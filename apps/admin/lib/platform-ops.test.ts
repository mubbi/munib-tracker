import { describe, expect, it } from "vitest";
import {
  AUTH_LIMITERS,
  authLimiterPattern,
  CDN_PROBE_TARGETS,
  GEOAPIFY_DEFAULT_DAILY_CREDITS,
  geoapifyDailyCaps,
  masjidCellPattern,
  masjidQuotaCounters,
  parseCounter,
  parseGeoapifyCredits,
  quotaState,
  rateLimitKey,
  redisNamespaceFrom,
  shapeCdnProbe,
  tvPairingPattern,
} from "./platform-ops";

const NS = "mt:production";

describe("Redis key layout (mirrors the API)", () => {
  it("namespaces like the API's redisNamespace()", () => {
    expect(redisNamespaceFrom({ REDIS_KEY_PREFIX: " prod ", NODE_ENV: "production" })).toBe(
      "mt:prod",
    );
    expect(redisNamespaceFrom({ NODE_ENV: "production" })).toBe("mt:production");
    expect(redisNamespaceFrom({})).toBe("mt:development");
  });

  it("builds durable rate-limit, auth, TV pairing and cell patterns", () => {
    expect(rateLimitKey(NS, "masjids:upstream:day")).toBe("mt:production:rl:masjids:upstream:day");
    expect(authLimiterPattern(NS, "guest")).toBe("mt:production:rl:auth:guest:*");
    expect(tvPairingPattern(NS)).toBe("mt:production:tv-pair:*");
    expect(masjidCellPattern(NS)).toBe("mt:production:masjids:cell:v1:*");
  });

  it("never lets one limiter's pattern match another (guest vs guest-create)", () => {
    const guest = authLimiterPattern(NS, "guest").replaceAll("*", "");
    expect("mt:production:rl:auth:guest-create:ip:1.2.3.4".startsWith(guest)).toBe(false);
  });

  it("keys Geoapify counters by UTC day", () => {
    const counters = masjidQuotaCounters(NS, "2026-12-21", 3_000);
    expect(counters.map((c) => c.key)).toContain(
      "mt:production:rl:masjids:geoapify:cells:2026-12-21",
    );
    expect(counters.find((c) => c.id === "geoapify-cells")?.limit).toBe(210);
    expect(counters.find((c) => c.id === "geoapify-details")?.limit).toBe(750);
    expect(new Set(counters.map((c) => c.id)).size).toBe(counters.length);
  });
});

describe("quota maths", () => {
  it("matches the API's Geoapify caps (70% cells at 10 credits, 25% details)", () => {
    expect(geoapifyDailyCaps(3_000)).toEqual({ cells: 210, details: 750 });
    expect(geoapifyDailyCaps(10_000)).toEqual({ cells: 700, details: 2_500 });
  });

  it("falls back to the free plan for a missing or invalid credit value", () => {
    expect(parseGeoapifyCredits(undefined)).toBe(GEOAPIFY_DEFAULT_DAILY_CREDITS);
    expect(parseGeoapifyCredits("abc")).toBe(GEOAPIFY_DEFAULT_DAILY_CREDITS);
    expect(parseGeoapifyCredits(-5)).toBe(GEOAPIFY_DEFAULT_DAILY_CREDITS);
    expect(parseGeoapifyCredits("12000")).toBe(12_000);
  });

  it("parses Redis INCR values", () => {
    expect(parseCounter("42")).toBe(42);
    expect(parseCounter(7)).toBe(7);
    expect(parseCounter(null)).toBe(0);
    expect(parseCounter("junk")).toBe(0);
  });

  it("flags high and spent quotas", () => {
    expect(quotaState(10, 100)).toBe("ok");
    expect(quotaState(80, 100)).toBe("high");
    expect(quotaState(100, 100)).toBe("spent");
    expect(quotaState(0, 0)).toBe("spent");
  });

  it("mirrors every API auth limiter with a positive limit", () => {
    for (const [kind, { limit }] of Object.entries(AUTH_LIMITERS)) {
      expect(limit, kind).toBeGreaterThan(0);
    }
  });
});

describe("shapeCdnProbe", () => {
  const target = CDN_PROBE_TARGETS[0];

  it("treats 2xx/3xx as reachable", () => {
    expect(shapeCdnProbe(target, { status: 200, latencyMs: 120 })).toMatchObject({
      ok: true,
      httpStatus: 200,
      latencyMs: 120,
      problem: null,
    });
  });

  it("explains jsDelivr refusals, missing files and network failures with fixed text", () => {
    expect(shapeCdnProbe(target, { status: 403, latencyMs: 50 }).problem).toMatch(/falls back/);
    expect(shapeCdnProbe(target, { status: 404, latencyMs: 50 }).problem).toMatch(/not found/);
    expect(shapeCdnProbe(target, { status: 429, latencyMs: 50 }).problem).toBe(
      "429 — rate limited",
    );
    expect(shapeCdnProbe(target, { status: 502, latencyMs: 50 }).problem).toBe("HTTP 502");
    expect(shapeCdnProbe(target, { status: 400, latencyMs: 50 })).toMatchObject({
      ok: false,
      problem: "HTTP 400",
    });
    expect(shapeCdnProbe(target, { status: 101, latencyMs: 50 }).ok).toBe(false);
    expect(shapeCdnProbe(target, { status: 304, latencyMs: 50 }).ok).toBe(true);
    expect(shapeCdnProbe(target, { error: "network", latencyMs: 30 })).toEqual({
      ...target,
      ok: false,
      httpStatus: null,
      latencyMs: 30,
      problem: "Unreachable (DNS / network)",
    });
    expect(shapeCdnProbe(target, { error: "timeout", latencyMs: 4000 })).toMatchObject({
      ok: false,
      httpStatus: null,
      problem: "Timed out",
    });
  });

  it("probes jsDelivr and its GitHub raw mirror for both datasets over https", () => {
    const urls = CDN_PROBE_TARGETS.map((t) => new URL(t.url));
    expect(urls.every((u) => u.protocol === "https:")).toBe(true);
    expect(urls.filter((u) => u.hostname === "raw.githubusercontent.com")).toHaveLength(2);
  });
});
