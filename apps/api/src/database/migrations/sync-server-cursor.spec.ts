import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { SyncServerCursor1720000020000 as Migration } from "./1720000020000-SyncServerCursor";

type Call = { sql: string; parameters?: unknown[] };

/** A runner that records statements; `ids` are the table's primary keys, in order. */
function runner(options: { ids?: string[]; inTransaction?: boolean; invalidIndex?: boolean } = {}) {
  const calls: Call[] = [];
  const events: string[] = [];
  const ids = options.ids ?? [];
  const self = {
    isTransactionActive: options.inTransaction ?? false,
    commitTransaction: vi.fn(async () => {
      events.push("commit");
      self.isTransactionActive = false;
    }),
    startTransaction: vi.fn(async () => {
      events.push("begin");
      self.isTransactionActive = true;
    }),
    query: vi.fn(async (sql: string, parameters?: unknown[]) => {
      const text = sql.replace(/\s+/g, " ").trim();
      calls.push({ sql: text, parameters });
      events.push(text);
      if (text.startsWith(`SELECT "id" FROM "sync_records"`)) {
        const after = String(parameters?.[0]);
        return ids
          .filter((id) => id > after)
          .slice(0, Migration.BATCH_SIZE)
          .map((id) => ({ id }));
      }
      if (text.startsWith("SELECT 1 FROM pg_index")) return options.invalidIndex ? [{}] : [];
      return undefined;
    }),
  };
  return { queryRunner: self as unknown as QueryRunner, calls, events, self };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("SyncServerCursor migration", () => {
  it("adds the column without a table rewrite and keeps the previous build working", async () => {
    const { queryRunner, calls } = runner();
    await new Migration().up(queryRunner);
    const ddl = calls.map((call) => call.sql);

    const add = ddl.find((sql) => sql.includes("ADD COLUMN"));
    expect(add).toContain(`ADD COLUMN IF NOT EXISTS "serverUpdatedAt" TIMESTAMP(3) WITH TIME ZONE`);
    // Nullable and without a default at creation: a catalog-only change.
    expect(add).not.toMatch(/NOT NULL|DEFAULT/);
    expect(ddl).toContain(
      `ALTER TABLE "sync_records" ALTER COLUMN "serverUpdatedAt" SET DEFAULT now()`,
    );
    // NOT NULL goes through a validated CHECK, so SET NOT NULL does not scan under a lock.
    const order = (needle: string) => ddl.findIndex((sql) => sql.includes(needle));
    expect(order("NOT VALID")).toBeGreaterThan(-1);
    expect(order("VALIDATE CONSTRAINT")).toBeGreaterThan(order("NOT VALID"));
    expect(order("SET NOT NULL")).toBeGreaterThan(order("VALIDATE CONSTRAINT"));
    expect(order(`DROP CONSTRAINT "CHK_sync_records_serverUpdatedAt"`)).toBeGreaterThan(
      order("SET NOT NULL"),
    );
  });

  it("stamps every content write through a trigger, but not the backfill", () => {
    expect(Migration.CREATE_FUNCTION).toContain(
      `NEW."serverUpdatedAt" := pg_catalog.clock_timestamp()`,
    );
    expect(Migration.CREATE_FUNCTION).toContain("SET search_path = ''");
    expect(Migration.CREATE_TRIGGER).toContain(
      `BEFORE INSERT OR UPDATE OF "data", "updatedAt", "deletedAt" ON "sync_records"`,
    );
    // The backfill sets only the cursor column, so the trigger does not fire for it.
    const set = Migration.BACKFILL.slice(
      Migration.BACKFILL.indexOf("SET"),
      Migration.BACKFILL.indexOf("WHERE"),
    );
    expect(set).toContain(`"serverUpdatedAt" =`);
    expect(set).not.toMatch(/"data"|"deletedAt"|"updatedAt" =/);
  });

  it("backfills from updatedAt, never later than now, only where it is still empty", () => {
    expect(Migration.BACKFILL).toContain(`LEAST("updatedAt" AT TIME ZONE 'UTC', now())`);
    expect(Migration.BACKFILL).toContain(`"serverUpdatedAt" IS NULL`);
  });

  it("backfills in primary-key ranges that cover every row exactly once", async () => {
    const ids = Array.from({ length: Migration.BATCH_SIZE * 2 + 3 }, (_, index) => uuid(index + 1));
    const { queryRunner, calls } = runner({ ids });
    await new Migration().up(queryRunner);

    const ranges = calls
      .filter((call) => call.sql.startsWith(`UPDATE "sync_records"`))
      .map((call) => call.parameters as [string, string]);
    expect(ranges).toHaveLength(3);
    expect(ranges[0]?.[0]).toBe("00000000-0000-0000-0000-000000000000");
    expect(ranges.at(-1)?.[1]).toBe(ids.at(-1));
    // Contiguous: each range starts (exclusive) where the previous one ended (inclusive).
    expect(ranges[1]?.[0]).toBe(ranges[0]?.[1]);
    expect(ranges[2]?.[0]).toBe(ranges[1]?.[1]);
    expect(ranges[0]?.[1]).toBe(ids[Migration.BATCH_SIZE - 1]);
  });

  it("runs outside a transaction: it commits the CLI one first and opens a new one at the end", async () => {
    const { queryRunner, events } = runner({ inTransaction: true });
    await new Migration().up(queryRunner);

    expect(events[0]).toBe("commit");
    expect(events.at(-1)).toBe("begin");
    expect(events.filter((event) => event === "commit" || event === "begin")).toHaveLength(2);
    expect(events.some((event) => event.startsWith("CREATE INDEX CONCURRENTLY"))).toBe(true);
  });

  it("reopens the transaction even when a statement fails", async () => {
    const { queryRunner, self, events } = runner({ inTransaction: true });
    self.query.mockImplementationOnce(async () => undefined); // SET lock_timeout
    self.query.mockImplementationOnce(async () => {
      throw new Error("lock timeout");
    });

    await expect(new Migration().up(queryRunner)).rejects.toThrow("lock timeout");

    expect(events.at(-1)).toBe("begin");
  });

  it("builds the pull index concurrently, after the backfill, replacing an invalid one", async () => {
    const { queryRunner, calls } = runner({ ids: [uuid(1)], invalidIndex: true });
    await new Migration().up(queryRunner);
    const ddl = calls.map((call) => call.sql);

    const create = ddl.findIndex((sql) => sql.startsWith("CREATE INDEX CONCURRENTLY"));
    expect(ddl[create]).toContain(
      `"IDX_sync_records_user_serverUpdatedAt" ON "sync_records" ("userId", "serverUpdatedAt", "id")`,
    );
    expect(create).toBeGreaterThan(ddl.findIndex((sql) => sql.startsWith(`UPDATE "sync_records"`)));
    expect(ddl[create - 1]).toBe(
      `DROP INDEX CONCURRENTLY IF EXISTS "IDX_sync_records_user_serverUpdatedAt"`,
    );
  });

  it("can be run again after a partial run", async () => {
    const { queryRunner, calls } = runner();
    await new Migration().up(queryRunner);
    const ddl = calls.map((call) => call.sql).join("\n");
    expect(ddl).toContain("ADD COLUMN IF NOT EXISTS");
    expect(ddl).toContain("CREATE OR REPLACE FUNCTION");
    expect(ddl).toContain(`DROP TRIGGER IF EXISTS "sync_records_stamp_server_updated_at"`);
    expect(ddl).toContain(`DROP CONSTRAINT IF EXISTS "CHK_sync_records_serverUpdatedAt"`);
    expect(ddl).toContain("CREATE INDEX CONCURRENTLY IF NOT EXISTS");
  });

  it("reverts the index, trigger, function and column", async () => {
    const { queryRunner, calls } = runner();
    await new Migration().down(queryRunner);
    expect(calls.map((call) => call.sql)).toEqual([
      `DROP INDEX IF EXISTS "IDX_sync_records_user_serverUpdatedAt"`,
      `DROP TRIGGER IF EXISTS "sync_records_stamp_server_updated_at" ON "sync_records"`,
      `DROP FUNCTION IF EXISTS "sync_records_stamp_server_updated_at"()`,
      `ALTER TABLE "sync_records" DROP COLUMN IF EXISTS "serverUpdatedAt"`,
    ]);
  });
});
