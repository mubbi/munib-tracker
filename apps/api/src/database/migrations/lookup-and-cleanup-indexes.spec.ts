import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { LookupAndCleanupIndexes1720000080000 as Migration } from "./1720000080000-LookupAndCleanupIndexes";

/** A runner that records statements and transaction boundaries. */
function runner(options: { inTransaction?: boolean; invalid?: string[] } = {}) {
  const events: string[] = [];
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
      events.push(text);
      if (text.startsWith("SELECT 1 FROM pg_index")) {
        return options.invalid?.includes(String(parameters?.[0])) ? [{}] : [];
      }
      return undefined;
    }),
  };
  return { queryRunner: self as unknown as QueryRunner, events };
}

const creates = (events: string[]) => events.filter((sql) => sql.startsWith("CREATE INDEX"));

describe("LookupAndCleanupIndexes migration", () => {
  it("builds every index concurrently and idempotently", async () => {
    const { queryRunner, events } = runner();
    await new Migration().up(queryRunner);

    expect(creates(events)).toEqual([
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "content_report_attachments_reportId_idx" ON "content_report_attachments" ("reportId")`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "surface_push_jobs_status_updated_idx" ON "surface_push_jobs" ("status", "updatedAt")`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "surface_push_registrations_status_expires_idx" ON "surface_push_registrations" ("status", "expiresAt")`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "surface_push_registrations_status_updated_idx" ON "surface_push_registrations" ("status", "updatedAt")`,
    ]);
    expect(events.some((sql) => sql.startsWith("DROP INDEX"))).toBe(false);
  });

  it("runs outside the CLI's transaction and reopens it afterwards", async () => {
    const { queryRunner, events } = runner({ inTransaction: true });
    await new Migration().up(queryRunner);

    expect(events[0]).toBe("commit");
    expect(events.at(-1)).toBe("begin");
    expect(queryRunner.isTransactionActive).toBe(true);
  });

  it("drops an invalid index left by an interrupted build before rebuilding it", async () => {
    const { queryRunner, events } = runner({ invalid: ["surface_push_jobs_status_updated_idx"] });
    await new Migration().up(queryRunner);

    const drop = events.indexOf(
      `DROP INDEX CONCURRENTLY IF EXISTS "surface_push_jobs_status_updated_idx"`,
    );
    expect(drop).toBeGreaterThan(-1);
    expect(
      events.findIndex((sql) => sql.includes(`"surface_push_jobs_status_updated_idx" ON`)),
    ).toBeGreaterThan(drop);
  });

  it("drops the indexes on revert", async () => {
    const { queryRunner, events } = runner();
    await new Migration().down(queryRunner);

    expect(events).toEqual(
      [...Migration.INDEXES].reverse().map((index) => `DROP INDEX IF EXISTS "${index.name}"`),
    );
  });
});
