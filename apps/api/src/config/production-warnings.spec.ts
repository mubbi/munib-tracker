import "reflect-metadata";
import { JwtService } from "@nestjs/jwt";
import { describe, expect, it } from "vitest";
import { NodeEnvironment } from "./env.schema";
import { validateEnvironment } from "./env.validation";
import {
  collectProductionWarnings,
  parseDurationSeconds,
  parseSignerDurationSeconds,
  resolveAccessTtl,
} from "./production-warnings";

const PROD = {
  NODE_ENV: NodeEnvironment.Production,
  REDIS_URL: "redis://cache",
  JWT_ACCESS_TTL: "15m",
  VERCEL: "1",
};

describe("parseDurationSeconds", () => {
  it.each([
    ["15m", 900],
    ["1h", 3600],
    ["30s", 30],
    ["7d", 604_800],
    [" 2H ", 7200],
  ])("parses %j", (value, seconds) => {
    expect(parseDurationSeconds(value)).toBe(seconds);
  });

  it.each([["900"], ["soon"], [""], ["1.5h"], [undefined]])("rejects %j", (value) => {
    expect(parseDurationSeconds(value)).toBeNull();
  });
});

describe("collectProductionWarnings", () => {
  it("is silent for a well-configured production deployment", () => {
    expect(
      collectProductionWarnings({
        ...PROD,
        LIVE_ACTIVITY_CRON_SECRET: "x".repeat(32),
        SURFACE_PUSH_CRON_SECRET: "y".repeat(40),
      }),
    ).toEqual([]);
  });

  it("is silent outside production", () => {
    expect(
      collectProductionWarnings({
        NODE_ENV: NodeEnvironment.Development,
        JWT_ACCESS_TTL: "30d",
        LIVE_ACTIVITY_CRON_SECRET: "short",
      }),
    ).toEqual([]);
  });

  it.each([[undefined], [""], ["   "]])(
    "warns that rate limits and TV pairing are per-instance without Redis (%j)",
    (REDIS_URL) => {
      const [warning, ...rest] = collectProductionWarnings({ ...PROD, REDIS_URL });
      expect(rest).toEqual([]);
      expect(warning).toContain("REDIS_URL is not set");
      expect(warning).toContain("PER INSTANCE");
      expect(warning).toContain("TV pairing");
    },
  );

  it("warns about short cron secrets by name, without echoing the secret", () => {
    const warnings = collectProductionWarnings({
      ...PROD,
      LIVE_ACTIVITY_CRON_SECRET: "hunter2",
      SURFACE_PUSH_CRON_SECRET: "also-short",
    });
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("LIVE_ACTIVITY_CRON_SECRET");
    expect(warnings[1]).toContain("SURFACE_PUSH_CRON_SECRET");
    expect(warnings.join(" ")).not.toContain("hunter2");
  });

  it("warns loudly when the legacy code-only TV pairing is switched back on", () => {
    const warnings = collectProductionWarnings({ ...PROD, AUTH_TV_LEGACY_PAIRING: true });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("AUTH_TV_LEGACY_PAIRING is on");
    expect(collectProductionWarnings({ ...PROD, AUTH_TV_LEGACY_PAIRING: false })).toEqual([]);
  });

  it("does not warn about an unset cron secret (the endpoint is closed)", () => {
    expect(collectProductionWarnings({ ...PROD, LIVE_ACTIVITY_CRON_SECRET: "" })).toEqual([]);
  });

  it.each([
    ["2h", "should live minutes"],
    ["7d", "capped at 24h"],
    ["900", "not a plain duration"],
  ])("warns about JWT_ACCESS_TTL=%s", (JWT_ACCESS_TTL, text) => {
    const warnings = collectProductionWarnings({ ...PROD, JWT_ACCESS_TTL });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(text);
  });

  it.each<[string, string, "none" | "long" | "capped"]>([
    ["exactly the recommended hour", "1h", "none"],
    ["the same hour in minutes", "60m", "none"],
    ["one minute over the hour", "61m", "long"],
    ["exactly the 24h ceiling (warned, not capped)", "24h", "long"],
    ["one minute past the ceiling", "1441m", "capped"],
  ])("treats JWT_ACCESS_TTL at %s (%s) correctly", (_label, JWT_ACCESS_TTL, expected) => {
    const warnings = collectProductionWarnings({ ...PROD, JWT_ACCESS_TTL });
    if (expected === "none") {
      expect(warnings).toEqual([]);
      return;
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`JWT_ACCESS_TTL is ${JWT_ACCESS_TTL}`);
    expect(warnings[0]).toContain("should live minutes");
    if (expected === "capped") expect(warnings[0]).toContain("capped at 24h");
    else expect(warnings[0]).not.toContain("capped");
  });

  it("warns when JWT_ACCESS_TTL is missing entirely (it would pass through unbounded)", () => {
    const warnings = collectProductionWarnings({ ...PROD, JWT_ACCESS_TTL: undefined });
    expect(warnings).toEqual([expect.stringContaining("not a plain duration")]);
  });

  it("measures a cron secret after trimming, flagging 31 characters but not 32", () => {
    const padded = `   ${"s".repeat(31)}   `;
    const shortWarnings = collectProductionWarnings({ ...PROD, SURFACE_PUSH_CRON_SECRET: padded });
    expect(shortWarnings).toEqual([expect.stringContaining("SURFACE_PUSH_CRON_SECRET")]);
    expect(shortWarnings[0]).toContain("32 characters");

    expect(
      collectProductionWarnings({ ...PROD, SURFACE_PUSH_CRON_SECRET: "s".repeat(32) }),
    ).toEqual([]);
    // Whitespace only counts as unset: the endpoint stays closed, nothing to flag.
    expect(collectProductionWarnings({ ...PROD, LIVE_ACTIVITY_CRON_SECRET: "    " })).toEqual([]);
  });

  it("reports every problem at once, Redis first, then cron secrets, then the access TTL", () => {
    const warnings = collectProductionWarnings({
      NODE_ENV: NodeEnvironment.Production,
      VERCEL: "1",
      REDIS_URL: undefined,
      JWT_ACCESS_TTL: "30d",
      LIVE_ACTIVITY_CRON_SECRET: "short-1",
      SURFACE_PUSH_CRON_SECRET: "short-2",
    });
    expect(warnings).toHaveLength(4);
    expect(warnings[0]).toContain("REDIS_URL is not set");
    expect(warnings[1]).toContain("LIVE_ACTIVITY_CRON_SECRET");
    expect(warnings[2]).toContain("SURFACE_PUSH_CRON_SECRET");
    expect(warnings[3]).toContain("JWT_ACCESS_TTL is 30d: capped at 24h");
    expect(warnings.join(" ")).not.toMatch(/short-[12]/);
  });

  it.each([
    ["unset", undefined],
    ["blank", "  "],
  ])("warns off Vercel when TRUST_PROXY_HOPS is unset (VERCEL %s)", (_label, VERCEL) => {
    const warnings = collectProductionWarnings({ ...PROD, VERCEL });
    expect(warnings).toEqual([expect.stringContaining("TRUST_PROXY_HOPS is not set")]);
    expect(warnings[0]).toContain("X-Forwarded-For");
  });

  it.each([[0], [1], [2]])(
    "does not warn off Vercel once TRUST_PROXY_HOPS=%i is set (0 = direct clients)",
    (TRUST_PROXY_HOPS) => {
      expect(collectProductionWarnings({ ...PROD, VERCEL: undefined, TRUST_PROXY_HOPS })).toEqual(
        [],
      );
    },
  );

  it("does not warn on Vercel, which trusts its single edge hop", () => {
    expect(collectProductionWarnings({ ...PROD, VERCEL: "1" })).toEqual([]);
  });

  it.each([[NodeEnvironment.Test], [undefined]])(
    "stays silent for NODE_ENV=%s even with every problem present",
    (NODE_ENV) => {
      expect(
        collectProductionWarnings({
          NODE_ENV,
          JWT_ACCESS_TTL: "soon",
          SURFACE_PUSH_CRON_SECRET: "short",
        }),
      ).toEqual([]);
    },
  );
});

describe("parseSignerDurationSeconds reads exactly what jsonwebtoken signs", () => {
  // Parity with the real signer (jsonwebtoken → ms), so the cap cannot drift
  // from the library's grammar.
  const signer = new JwtService({ secret: "parity-secret" });
  const signerSeconds = (expiresIn: string): number | null => {
    try {
      const token = signer.sign({ sub: "p" }, { expiresIn: expiresIn as never });
      const { exp, iat } = signer.decode(token) as { exp: number; iat: number };
      return exp - iat;
    } catch {
      return null;
    }
  };

  it.each([
    ["15m"],
    ["1h"],
    ["1y"],
    ["2 yrs"],
    ["2w"],
    ["3 Weeks"],
    ["30 days"],
    ["1.5h"],
    [".5d"],
    ["20 minutes"],
    ["10 secs"],
    ["604800000"],
    ["90000ms"],
    ["2500 msecs"],
    ["soon"],
    ["5 fortnights"],
    ["1e3"],
    ["Infinity"],
    ["1h "],
    [`${"1".repeat(101)}`],
  ])("matches the signer for %j", (value) => {
    const fromSigner = signerSeconds(value);
    const parsed = parseSignerDurationSeconds(value);
    // Positive lifetimes match exactly; anything the signer rejects, or reads as
    // zero / negative, is unusable (null). Surrounding whitespace is trimmed
    // before signing, so "1h " is usable even though ms itself rejects it.
    if (value !== value.trim()) {
      expect(parsed).toBe(signerSeconds(value.trim()));
    } else if (fromSigner === null || fromSigner <= 0) {
      expect(parsed).toBeNull();
    } else {
      expect(parsed).toBe(fromSigner);
    }
  });

  it.each([
    ["1y", { seconds: 86_400, source: "capped" }],
    ["604800000", { seconds: 86_400, source: "capped" }],
    ["15m", { seconds: 900, source: "configured" }],
    ["-5m", { seconds: 900, source: "default" }],
    ["garbage", { seconds: 900, source: "default" }],
    [undefined, { seconds: 900, source: "default" }],
  ])("resolveAccessTtl(%j)", (value, expected) => {
    expect(resolveAccessTtl(value)).toEqual(expected);
  });
});

describe("JWT_ACCESS_TTL warnings agree with what TokenService actually signs", () => {
  it.each([
    ["1y", "capped at 24h"],
    ["2w", "capped at 24h"],
    ["30 days", "capped at 24h"],
    ["604800000", "capped at 24h"],
  ])("flags %j, which the signer accepts, as capped (not passed through)", (ttl, text) => {
    const warnings = collectProductionWarnings({ ...PROD, JWT_ACCESS_TTL: ttl });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("not a plain duration");
    expect(warnings[0]).toContain(text);
    expect(warnings[0]).not.toContain("unbounded");
  });

  it.each([["soon"], ["-1h"], ["45"], [undefined]])(
    "says an unusable value %j falls back to the 15m default",
    (JWT_ACCESS_TTL) => {
      const warnings = collectProductionWarnings({ ...PROD, JWT_ACCESS_TTL });
      expect(warnings).toEqual([expect.stringContaining("not a plain duration")]);
      expect(warnings[0]).toContain("15m default");
      expect(warnings[0]).not.toContain("unbounded");
    },
  );

  it("does not warn about an undocumented form that resolves to a short lifetime as long", () => {
    const warnings = collectProductionWarnings({ ...PROD, JWT_ACCESS_TTL: "20 minutes" });
    expect(warnings).toEqual([expect.stringContaining("not a plain duration")]);
    expect(warnings[0]).toContain("1200s");
    expect(warnings[0]).not.toContain("capped");
  });
});

describe("validateEnvironment stays bootable for unsafe-but-working production config", () => {
  it("does not refuse to boot without Redis, with a short cron secret or a long access TTL", () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: "production",
        DATABASE_TYPE: "postgres",
        JWT_SECRET: "a".repeat(48),
        CORS_ORIGINS: "https://app.example.com",
        JWT_ACCESS_TTL: "7d",
        LIVE_ACTIVITY_CRON_SECRET: "short",
      }),
    ).not.toThrow();
  });
});
