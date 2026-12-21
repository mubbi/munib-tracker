import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

let captured: SQL | null = null;
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({
  getDb: () => ({
    execute: async (query: SQL) => {
      captured = query;
      return {
        rows: [
          { users: "2", ayahs_tracked: "10", due_today: "3", needs_revision: "1", at_top: "0" },
        ],
      };
    },
  }),
}));

const { memorizationStats } = await import("./quran-practice");

describe("memorizationStats", () => {
  it("only casts object-shaped text to jsonb, so one malformed row can't fail the page", async () => {
    const stats = await memorizationStats("2026-12-21");
    expect(stats).toEqual({
      users: 2,
      ayahsTracked: 10,
      dueToday: 3,
      needsRevision: 1,
      atTopOfLadder: 0,
    });
    const { sql } = new PgDialect().sqlToQuery(captured as SQL);
    expect(sql).toContain(`case
          when "sync_records"."data"::text ~ '^\\s*[{]' and "sync_records"."data"::text ~ '[}]\\s*$'
          then ("sync_records"."data"::text)::jsonb`);
  });
});
