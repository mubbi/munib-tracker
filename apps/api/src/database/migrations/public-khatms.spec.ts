import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { PublicKhatms1720000084000 } from "./1720000084000-PublicKhatms";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("PublicKhatms migration", () => {
  it("adds private-by-default visibility, a khatm-only public rule and the requests table", async () => {
    const ddl = (await statements((runner) => new PublicKhatms1720000084000().up(runner))).join(
      "\n",
    );
    expect(ddl).toContain(`ADD COLUMN "visibility" varchar(8) NOT NULL DEFAULT 'private'`);
    expect(ddl).toContain(`ADD COLUMN "joinMode" varchar(8) NOT NULL DEFAULT 'instant'`);
    expect(ddl).toContain(`CHECK ("visibility" = 'private' OR "type" = 'khatm_group')`);
    expect(ddl).toMatch(
      /CREATE INDEX "circles_public_khatm_idx"[\s\S]*WHERE "visibility" = 'public'/,
    );
    expect(ddl).toContain(`CREATE TABLE "circle_join_requests"`);
    expect(ddl).toContain(`REFERENCES "circles"("id") ON DELETE CASCADE`);
    expect(ddl).toMatch(
      /CREATE UNIQUE INDEX "circle_join_requests_pending_unique"[\s\S]*WHERE "status" = 'pending'/,
    );
    expect(ddl).toContain(`ALTER TABLE "circle_join_requests" FORCE ROW LEVEL SECURITY`);
  });

  it("reverts everything it added, table first", async () => {
    const sql = await statements((runner) => new PublicKhatms1720000084000().down(runner));
    expect(sql[0]).toBe(`DROP TABLE IF EXISTS "circle_join_requests"`);
    expect(sql.join("\n")).toContain(`DROP COLUMN IF EXISTS "visibility"`);
    expect(sql.join("\n")).toContain(`DROP COLUMN IF EXISTS "joinMode"`);
  });
});
