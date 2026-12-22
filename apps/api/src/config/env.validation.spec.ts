import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { DEV_JWT_SECRET } from "./env.schema";
import { parseCorsOrigins, validateEnvironment } from "./env.validation";

const STRONG_SECRET = "a".repeat(48);

/** Minimal production config that passes the class-validator decorators. */
function prodConfig(overrides: Record<string, unknown> = {}) {
  return {
    NODE_ENV: "production",
    DATABASE_TYPE: "postgres",
    JWT_SECRET: STRONG_SECRET,
    CORS_ORIGINS: "https://app.example.com",
    ...overrides,
  };
}

describe("validateEnvironment", () => {
  it("accepts dev/test defaults (insecure JWT secret allowed outside production)", () => {
    const env = validateEnvironment({ NODE_ENV: "test", DATABASE_TYPE: "sqlite" });
    expect(env.JWT_SECRET).toBe(DEV_JWT_SECRET);
  });

  it("rejects the development JWT secret in production", () => {
    expect(() => validateEnvironment(prodConfig({ JWT_SECRET: DEV_JWT_SECRET }))).toThrow(
      /JWT_SECRET/,
    );
  });

  it("rejects a too-short JWT secret in production", () => {
    expect(() => validateEnvironment(prodConfig({ JWT_SECRET: "short-secret" }))).toThrow(
      /at least 32/,
    );
  });

  it("accepts a strong unique JWT secret in production", () => {
    expect(() => validateEnvironment(prodConfig())).not.toThrow();
  });

  it("requires an explicit CORS allowlist in production", () => {
    expect(() => validateEnvironment(prodConfig({ CORS_ORIGINS: "" }))).toThrow(/CORS_ORIGINS/);
  });
});

describe("TRUST_PROXY_HOPS", () => {
  const hops = (value?: unknown) =>
    validateEnvironment({
      NODE_ENV: "test",
      DATABASE_TYPE: "sqlite",
      ...(value === undefined ? {} : { TRUST_PROXY_HOPS: value }),
    }).TRUST_PROXY_HOPS;

  it.each([[undefined], [null], [""], ["   "]])(
    "is unset for %j (platform default applies)",
    (value) => {
      expect(hops(value)).toBeUndefined();
    },
  );

  it.each([
    ["0", 0],
    [" 2 ", 2],
    ["10", 10],
    [1, 1],
  ])("accepts %j", (value, want) => {
    expect(hops(value)).toBe(want);
  });

  it.each([["yes"], ["1.5"], ["-1"], ["11"], ["2 hops"]])("refuses to boot with %j", (value) => {
    expect(() => hops(value)).toThrow(/TRUST_PROXY_HOPS/);
  });
});

describe("GUEST_PURGE_AFTER_DAYS", () => {
  const days = (value?: unknown) =>
    validateEnvironment({
      NODE_ENV: "test",
      DATABASE_TYPE: "sqlite",
      ...(value === undefined ? {} : { GUEST_PURGE_AFTER_DAYS: value }),
    }).GUEST_PURGE_AFTER_DAYS;

  it.each([[undefined], [""], ["  "]])("defaults to 30 days for %j", (value) => {
    expect(days(value)).toBe(30);
  });

  it.each([
    ["0", 0],
    ["90", 90],
    [7, 7],
  ])("accepts %j (0 turns the cleanup off)", (value, want) => {
    expect(days(value)).toBe(want);
  });

  it.each([["-1"], ["1.5"], ["soon"], ["3651"]])("refuses to boot with %j", (value) => {
    expect(() => days(value)).toThrow(/GUEST_PURGE_AFTER_DAYS/);
  });
});

describe("OVERPASS_URL", () => {
  const overpass = (value?: unknown) =>
    validateEnvironment({
      NODE_ENV: "test",
      DATABASE_TYPE: "sqlite",
      ...(value === undefined ? {} : { OVERPASS_URL: value }),
    }).OVERPASS_URL;

  it.each([[undefined], [null], [""], ["  "]])(
    "is unset for %j (public mirrors apply)",
    (value) => {
      expect(overpass(value)).toBeUndefined();
    },
  );

  it.each([
    ["https://overpass.example/api/interpreter"],
    ["https://a.example/api, https://b.example/api"],
    ["  https://a.example/api,https://b.example/api  "],
  ])("accepts %j", (value) => {
    expect(overpass(value)).toBe(value.trim());
  });

  it.each([
    ["http://insecure.example/api"],
    ["https://a.example/api, http://b.example/api"],
    ["overpass.example/api"],
    ["https://a.example/api,"],
    ["https://a.example/api https://b.example/api"],
  ])("refuses to boot with %j", (value) => {
    expect(() => overpass(value)).toThrow(/OVERPASS_URL/);
  });
});

describe("AUTH_TV_LEGACY_PAIRING", () => {
  const flag = (value?: unknown) =>
    validateEnvironment({
      NODE_ENV: "test",
      DATABASE_TYPE: "sqlite",
      ...(value === undefined ? {} : { AUTH_TV_LEGACY_PAIRING: value }),
    }).AUTH_TV_LEGACY_PAIRING;

  it("is off by default", () => {
    expect(flag()).toBe(false);
  });

  it.each([["true"], [true]])("is on only for %j", (value) => {
    expect(flag(value)).toBe(true);
  });

  it.each([["false"], ["1"], ["yes"], ["TRUE "], [""], [false]])("stays off for %j", (value) => {
    expect(flag(value)).toBe(false);
  });
});

describe("parseCorsOrigins", () => {
  it("denies (returns false) when unset so credentialed CORS never reflects an origin", () => {
    expect(parseCorsOrigins(undefined)).toBe(false);
    expect(parseCorsOrigins("")).toBe(false);
    expect(parseCorsOrigins("   ")).toBe(false);
  });

  it("returns the parsed allowlist when configured", () => {
    expect(parseCorsOrigins("https://a.com, https://b.com")).toEqual([
      "https://a.com",
      "https://b.com",
    ]);
  });
});

describe("validateEnvironment (decorator errors)", () => {
  it("throws class-validator errors for invalid values", () => {
    expect(() => validateEnvironment({ NODE_ENV: "staging-ish", DATABASE_TYPE: "sqlite" })).toThrow(
      /NODE_ENV/,
    );
  });

  it("rejects an empty production JWT secret", () => {
    expect(() => validateEnvironment(prodConfig({ JWT_SECRET: "" }))).toThrow();
  });
});

describe("parseCorsOrigins (separators only)", () => {
  it("denies when the list contains only separators", () => {
    expect(parseCorsOrigins(" , ,")).toBe(false);
  });
});
