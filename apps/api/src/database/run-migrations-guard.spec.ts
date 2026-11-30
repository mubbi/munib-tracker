import { describe, expect, it } from "vitest";

import { decideMigrations, shouldRunMigrations } from "../../scripts/run-migrations.mjs";

describe("migration guard (DEPLOY-1)", () => {
  it("runs locally / in CI (not on Vercel)", () => {
    expect(shouldRunMigrations({})).toBe(true);
  });

  it("runs on Vercel production", () => {
    expect(shouldRunMigrations({ VERCEL: "1", VERCEL_ENV: "production" })).toBe(true);
  });

  it("skips Vercel preview and development builds", () => {
    expect(shouldRunMigrations({ VERCEL: "1", VERCEL_ENV: "preview" })).toBe(false);
    expect(shouldRunMigrations({ VERCEL: "1", VERCEL_ENV: "development" })).toBe(false);
    expect(shouldRunMigrations({ VERCEL: "1" })).toBe(false);
  });

  it("RUN_MIGRATIONS opt-in forces a preview run", () => {
    for (const v of ["1", "true", "TRUE", " yes "]) {
      expect(shouldRunMigrations({ VERCEL_ENV: "preview", RUN_MIGRATIONS: v })).toBe(true);
    }
  });

  it("RUN_MIGRATIONS=0 skips even in production", () => {
    expect(shouldRunMigrations({ VERCEL_ENV: "production", RUN_MIGRATIONS: "0" })).toBe(false);
  });

  it("ignores unrecognised RUN_MIGRATIONS values", () => {
    expect(shouldRunMigrations({ VERCEL_ENV: "preview", RUN_MIGRATIONS: "maybe" })).toBe(false);
    expect(decideMigrations({ VERCEL_ENV: "preview" }).reason).toContain("preview");
  });
});
