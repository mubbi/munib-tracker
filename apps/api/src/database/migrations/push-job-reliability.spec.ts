import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { PushJobReliability1720000017000 } from "./1720000017000-PushJobReliability";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("PushJobReliability migration", () => {
  it("adds only nullable columns so the previous build keeps working", async () => {
    const ddl = (
      await statements((runner) => new PushJobReliability1720000017000().up(runner))
    ).join("\n");
    expect(ddl).toContain(`ADD COLUMN "nextAttemptAt" TIMESTAMP`);
    expect(ddl).toContain(`ADD COLUMN "expoTicketId" varchar(64)`);
    expect(ddl).toContain(`ADD COLUMN "expoTicketAt" TIMESTAMP`);
    expect(ddl).not.toMatch(/(varchar\(\d+\)|TIMESTAMP) NOT NULL/);
  });

  it("de-duplicates push tokens under a write lock before the unique index", async () => {
    const sql = await statements((runner) => new PushJobReliability1720000017000().up(runner));
    const lock = sql.findIndex((s) => s.includes(`LOCK TABLE "push_tokens"`));
    const dedupe = sql.indexOf(PushJobReliability1720000017000.DEDUPE_PUSH_TOKENS);
    const unique = sql.findIndex((s) =>
      s.includes(`CREATE UNIQUE INDEX "push_tokens_token_unique"`),
    );
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(dedupe);
    expect(dedupe).toBeLessThan(unique);
    expect(sql[unique]).toContain(`(md5("token"))`);
    expect(sql.join("\n")).toContain(`USING hash ("token")`);
  });

  it("keeps the most recently registered row of each token", () => {
    const dedupe = PushJobReliability1720000017000.DEDUPE_PUSH_TOKENS;
    // The deleted row is the older one (ties broken by id), never the newer.
    expect(dedupe).toContain(`"older"."updatedAt" < "newer"."updatedAt"`);
    expect(dedupe).toContain(`"older"."id" < "newer"."id"`);
    expect(dedupe).toMatch(/^DELETE FROM "push_tokens" AS "older"/);
  });

  it("indexes auth_sessions by user and the unchecked Expo tickets", async () => {
    const ddl = (
      await statements((runner) => new PushJobReliability1720000017000().up(runner))
    ).join("\n");
    expect(ddl).toContain(`CREATE INDEX "IDX_auth_sessions_userId" ON "auth_sessions" ("userId")`);
    expect(ddl).toMatch(
      /"surface_push_jobs_expo_ticket_idx"[\s\S]*WHERE "expoTicketId" IS NOT NULL/,
    );
    expect(ddl).toMatch(/"push_tokens_expo_ticket_idx"[\s\S]*WHERE "expoTicketId" IS NOT NULL/);
  });

  it("backfills hashed guest device ids without double-hashing (API-SEC-10)", async () => {
    const sql = await statements((runner) => new PushJobReliability1720000017000().up(runner));
    for (const table of ["push_tokens", "surface_push_registrations"]) {
      const backfill = sql.find((s) => s.startsWith(`UPDATE "${table}"`));
      expect(backfill).toContain(`encode(sha256(convert_to("deviceId", 'UTF8')), 'hex')`);
      expect(backfill).toContain(`"deviceId" !~ '^[0-9a-f]{64}$'`);
    }
  });

  it("does not opt out of the CLI's single-transaction mode", () => {
    expect(
      (new PushJobReliability1720000017000() as { transaction?: boolean }).transaction,
    ).toBeUndefined();
  });

  it("reverts every column and index", async () => {
    const ddl = (
      await statements((runner) => new PushJobReliability1720000017000().down(runner))
    ).join("\n");
    for (const index of [
      "IDX_auth_sessions_userId",
      "push_tokens_token_lookup_idx",
      "push_tokens_token_unique",
      "push_tokens_expo_ticket_idx",
      "surface_push_jobs_expo_ticket_idx",
    ]) {
      expect(ddl).toContain(`DROP INDEX "${index}"`);
    }
    expect(ddl).toContain(`DROP COLUMN "expoTicketAt"`);
    expect(ddl).toContain(`DROP COLUMN "nextAttemptAt"`);
  });
});
