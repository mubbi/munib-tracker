import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import {
  audienceWhereClause,
  matchingPushTokenExistsSql,
  pushTokenMatchSql,
} from "./broadcastFilters";

vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  return { getDb: () => drizzle.mock() };
});

const dialect = new PgDialect();

describe("pushTokenMatchSql", () => {
  it("is undefined without device filters (every token of the user)", () => {
    expect(pushTokenMatchSql({})).toBeUndefined();
    expect(pushTokenMatchSql({ activeWithinDays: 7, platforms: [], locales: [] })).toBeUndefined();
  });

  it("matches platform AND language on the same token", () => {
    const match = pushTokenMatchSql({ platforms: ["ios"], locales: ["ar", "ur"] });
    if (!match) throw new Error("expected a predicate");
    const { sql, params } = dialect.sqlToQuery(match);
    expect(sql).toMatch(/"clientPlatform" in \(\$1\) and "push_tokens"\."locale" in \(\$2, \$3\)/);
    expect(params).toEqual(["ios", "ar", "ur"]);
  });
});

describe("audienceWhereClause", () => {
  it("requires one token matching every device filter (same set the push goes to)", () => {
    const where = audienceWhereClause("all_linked", { platforms: ["web"], locales: ["en"] });
    if (!where) throw new Error("expected a where clause");
    const { sql, params } = dialect.sqlToQuery(where);
    expect(sql.match(/exists \(/g)).toHaveLength(1);
    // Live linked accounts only: closed (tombstoned) accounts never get a broadcast.
    expect(sql).toContain(
      '"users"."accountType" = \'user\' and not (coalesce("users"."email", \'\') ~* ',
    );
    expect(params).toEqual(expect.arrayContaining(["web", "en"]));
  });
});

describe("matchingPushTokenExistsSql", () => {
  it("checks for any token of the user without device filters", () => {
    const { sql, params } = dialect.sqlToQuery(matchingPushTokenExistsSql({}));
    expect(sql).toMatch(
      /^exists \(select .* from "push_tokens" where "push_tokens"\."userId" = "users"\."id"\)$/,
    );
    expect(params).toEqual([]);
  });
});
