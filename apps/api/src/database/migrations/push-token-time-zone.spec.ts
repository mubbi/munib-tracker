import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { PushTokenTimeZone1720000021000 } from "./1720000021000-PushTokenTimeZone";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("PushTokenTimeZone migration", () => {
  it("adds a nullable varchar(64) column with a plain index and no backfill", async () => {
    const sql = await statements((runner) => new PushTokenTimeZone1720000021000().up(runner));
    expect(sql).toEqual([
      `ALTER TABLE "push_tokens" ADD COLUMN "timeZone" varchar(64)`,
      `CREATE INDEX "push_tokens_timeZone_idx" ON "push_tokens" ("timeZone")`,
    ]);
  });

  it("reverts the index and the column", async () => {
    const sql = await statements((runner) => new PushTokenTimeZone1720000021000().down(runner));
    expect(sql).toEqual([
      `DROP INDEX "push_tokens_timeZone_idx"`,
      `ALTER TABLE "push_tokens" DROP COLUMN "timeZone"`,
    ]);
  });
});
