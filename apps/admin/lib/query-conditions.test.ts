import { authSessionsTable, usersTable } from "@munib-tracker/db/schema";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { HUMAN_SIGNAL_SQL } from "./guest-quality";
import {
  ACTIVE_USER_SQL,
  containsPattern,
  dateRangeOn,
  escapeLike,
  GUEST_USER_SQL,
  isUuid,
  MAX_SEARCH_LENGTH,
  normalizeSearchTerm,
  selectField,
  whereAll,
} from "./query-conditions";

describe("query-conditions", () => {
  it("exports linked/guest SQL fragments", () => {
    expect(ACTIVE_USER_SQL).toBeTruthy();
    expect(GUEST_USER_SQL).toBeTruthy();
  });

  it("whereAll returns undefined when no conditions", () => {
    expect(whereAll([])).toBeUndefined();
    expect(whereAll([undefined, undefined])).toBeUndefined();
  });

  it("whereAll combines defined conditions", () => {
    const a = sql`1 = 1`;
    const b = sql`2 = 2`;
    const combined = whereAll([undefined, a, undefined, b]);
    expect(combined).toBeTruthy();
  });

  it("dateRangeOn is undefined without bounds", () => {
    expect(dateRangeOn(usersTable.createdAt)).toBeUndefined();
  });

  it.each([
    ["from only", new Date("2026-01-01"), undefined],
    ["to only", undefined, new Date("2026-02-01")],
    ["both bounds", new Date("2026-01-01"), new Date("2026-02-01")],
  ])("dateRangeOn builds a condition with %s", (_label, from, to) => {
    expect(dateRangeOn(usersTable.createdAt, from, to)).toBeDefined();
  });
});

describe("isUuid", () => {
  it("accepts canonical UUIDs in any case, with surrounding space", () => {
    expect(isUuid("3f2504e0-4f89-41d3-9a0c-0305e82c3301")).toBe(true);
    expect(isUuid(" 3F2504E0-4F89-41D3-9A0C-0305E82C3301 ")).toBe(true);
  });

  it.each([
    "",
    "alice@example.com",
    "3f2504e0",
    "3f2504e0-4f89-41d3-9a0c-0305e82c330g",
    undefined,
    null,
  ])("rejects %s", (value) => {
    expect(isUuid(value)).toBe(false);
  });
});

describe("LIKE helpers", () => {
  it("escapes backslash, percent and underscore", () => {
    expect(escapeLike("100%_a\\b")).toBe("100\\%\\_a\\\\b");
  });

  it("builds a capped, escaped contains pattern", () => {
    expect(containsPattern("  50%  ")).toBe("%50\\%%");
    expect(containsPattern("y".repeat(MAX_SEARCH_LENGTH + 50))).toHaveLength(MAX_SEARCH_LENGTH + 2);
  });

  it("normalises blank search text to undefined", () => {
    expect(normalizeSearchTerm("   ")).toBeUndefined();
    expect(normalizeSearchTerm(undefined)).toBeUndefined();
    expect(normalizeSearchTerm(" ok ")).toBe("ok");
  });
});

describe("selectField (single-table select qualifiers)", () => {
  const mockDb = drizzle.mock();
  const correlated = sql`(select count(*) from ${authSessionsTable} where ${authSessionsTable.userId} = ${usersTable.id})`;

  it("keeps table qualifiers on a correlated subquery", () => {
    const query = mockDb
      .select({ id: usersTable.id, n: selectField<number>(correlated) })
      .from(usersTable)
      .toSQL().sql;
    expect(query).toContain('"auth_sessions"."userId" = "users"."id"');
  });

  it("documents the Drizzle behaviour it guards against", () => {
    const query = mockDb.select({ id: usersTable.id, n: correlated }).from(usersTable).toSQL().sql;
    expect(query).toContain('where "userId" = "id"');
  });

  it("HUMAN_SIGNAL_SQL stays correlated when used directly as a field", () => {
    const query = mockDb
      .select({ id: usersTable.id, human: HUMAN_SIGNAL_SQL })
      .from(usersTable)
      .toSQL().sql;
    expect(query).not.toMatch(/"userId" = "id"/);
    expect(query).toContain('"auth_sessions"."userId" = "users"."id"');
  });
});
