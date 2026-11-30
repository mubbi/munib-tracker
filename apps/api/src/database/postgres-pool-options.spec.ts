import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_POOL_IDLE_TIMEOUT_MS,
  DEFAULT_POOL_MAX,
  DEFAULT_POOL_MAX_SERVERLESS,
  DEFAULT_STATEMENT_TIMEOUT_MS,
  POSTGRES_CLIENT_UTF8_OPTIONS,
  resolvePostgresRuntimePoolOptions,
  toTypeOrmPostgresOptions,
} from "./postgres-connection";

describe("resolvePostgresRuntimePoolOptions (DB-2)", () => {
  it("uses a small pool and a statement timeout by default on Vercel", () => {
    expect(resolvePostgresRuntimePoolOptions({ VERCEL: "1" })).toEqual({
      max: DEFAULT_POOL_MAX_SERVERLESS,
      idleTimeoutMillis: DEFAULT_POOL_IDLE_TIMEOUT_MS,
      connectionTimeoutMillis: DEFAULT_CONNECT_TIMEOUT_MS,
      query_timeout: DEFAULT_STATEMENT_TIMEOUT_MS + 5_000,
      options: `${POSTGRES_CLIENT_UTF8_OPTIONS} -c statement_timeout=${DEFAULT_STATEMENT_TIMEOUT_MS}`,
    });
    expect(DEFAULT_POOL_MAX_SERVERLESS).toBeLessThanOrEqual(5);
  });

  it("keeps node-pg's pool size outside serverless", () => {
    expect(resolvePostgresRuntimePoolOptions({}).max).toBe(DEFAULT_POOL_MAX);
  });

  it("reads every knob from env", () => {
    expect(
      resolvePostgresRuntimePoolOptions({
        VERCEL: "1",
        DATABASE_POOL_MAX: "5",
        DATABASE_POOL_IDLE_TIMEOUT_MS: "5000",
        DATABASE_CONNECT_TIMEOUT_MS: "8000",
        DATABASE_STATEMENT_TIMEOUT_MS: "12000",
      }),
    ).toEqual({
      max: 5,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 8_000,
      query_timeout: 17_000,
      options: `${POSTGRES_CLIENT_UTF8_OPTIONS} -c statement_timeout=12000`,
    });
  });

  it("turns both statement timeouts off with 0", () => {
    const options = resolvePostgresRuntimePoolOptions({ DATABASE_STATEMENT_TIMEOUT_MS: "0" });
    expect(options.options).toBe(POSTGRES_CLIENT_UTF8_OPTIONS);
    expect(options).not.toHaveProperty("query_timeout");
  });

  it.each([
    ["DATABASE_POOL_MAX", "0"],
    ["DATABASE_POOL_MAX", "500"],
    ["DATABASE_POOL_MAX", "three"],
    ["DATABASE_POOL_IDLE_TIMEOUT_MS", "-1"],
    ["DATABASE_CONNECT_TIMEOUT_MS", "1.5"],
    ["DATABASE_STATEMENT_TIMEOUT_MS", "  "],
  ])("falls back to the safe default for %s=%j", (key, value) => {
    expect(resolvePostgresRuntimePoolOptions({ VERCEL: "1", [key]: value })).toEqual(
      resolvePostgresRuntimePoolOptions({ VERCEL: "1" }),
    );
  });

  it("never time-limits the migration CLI options", () => {
    const cli = toTypeOrmPostgresOptions({
      host: "db",
      port: 5432,
      username: "u",
      password: "p",
      database: "d",
      ssl: false,
    });
    expect(cli.extra).toEqual({ options: POSTGRES_CLIENT_UTF8_OPTIONS });
  });
});
