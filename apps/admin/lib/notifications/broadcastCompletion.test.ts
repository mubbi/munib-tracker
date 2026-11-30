import * as schema from "@munib-tracker/db/schema";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it, vi } from "vitest";
import { buildClaimBatchQuery, isBroadcastTerminal } from "./broadcastCompletion";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));

// Query builder only — `drizzle.mock()` never opens a connection.
const db = drizzle.mock({ schema });

describe("buildClaimBatchQuery", () => {
  it("is a compare-and-set on the cursor that only claims active broadcasts", () => {
    const now = new Date("2026-03-10T08:00:00Z");
    const { sql, params } = buildClaimBatchQuery(
      db,
      { id: 7, cursorUserId: "00000000-0000-4000-8000-000000000001" },
      "00000000-0000-4000-8000-000000000200",
      now,
    ).toSQL();

    expect(sql).toMatch(
      /^update "admin_broadcasts" set "status" = \$\d+, "cursor_user_id" = \$\d+/,
    );
    expect(sql).toContain('"admin_broadcasts"."id" = $');
    // The WHERE pins the cursor value this worker read — a concurrent winner makes it miss.
    expect(sql).toContain('"admin_broadcasts"."cursor_user_id" = $');
    expect(sql).toMatch(/"admin_broadcasts"\."status" in \(\$\d+, \$\d+, \$\d+\)/);
    expect(sql).toContain("returning");
    expect(params).toEqual(
      expect.arrayContaining([
        "processing",
        "00000000-0000-4000-8000-000000000200",
        7,
        "00000000-0000-4000-8000-000000000001",
        "pending",
        "scheduled",
      ]),
    );
  });
});

describe("isBroadcastTerminal", () => {
  it("treats completed and cancelled as terminal, failed as resumable", () => {
    expect(isBroadcastTerminal("completed")).toBe(true);
    expect(isBroadcastTerminal("cancelled")).toBe(true);
    expect(isBroadcastTerminal("failed")).toBe(false);
    expect(isBroadcastTerminal("processing")).toBe(false);
  });
});
