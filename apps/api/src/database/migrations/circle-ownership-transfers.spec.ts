import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { CircleOwnershipTransfers1720000023000 } from "./1720000023000-CircleOwnershipTransfers";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("CircleOwnershipTransfers migration", () => {
  it("creates one additive table with one pending offer per circle and forced RLS", async () => {
    const ddl = (
      await statements((runner) => new CircleOwnershipTransfers1720000023000().up(runner))
    ).join("\n");
    expect(ddl).toContain(`CREATE TABLE "circle_ownership_transfers"`);
    expect(ddl).toContain(`REFERENCES "circles"("id") ON DELETE CASCADE`);
    expect(ddl).toMatch(
      /CREATE UNIQUE INDEX "circle_ownership_transfers_pending_unique"[\s\S]*WHERE "status" = 'pending'/,
    );
    expect(ddl).toContain(`ENABLE ROW LEVEL SECURITY`);
    expect(ddl).toContain(`FORCE ROW LEVEL SECURITY`);
    expect(ddl).not.toMatch(/ALTER TABLE "circles"|ALTER TABLE "circle_members"/);
  });

  it("drops only its own table", async () => {
    const sql = await statements((runner) =>
      new CircleOwnershipTransfers1720000023000().down(runner),
    );
    expect(sql).toEqual([`DROP TABLE IF EXISTS "circle_ownership_transfers"`]);
  });
});
