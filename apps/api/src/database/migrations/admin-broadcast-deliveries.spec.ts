import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { AdminBroadcastDeliveries1720000022000 } from "./1720000022000-AdminBroadcastDeliveries";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) =>
      String((call as unknown[])[0])
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
}

describe("AdminBroadcastDeliveries migration", () => {
  it("is named after its class and timestamp (TypeORM's migrations table key)", () => {
    expect(new AdminBroadcastDeliveries1720000022000().name).toBe(
      "AdminBroadcastDeliveries1720000022000",
    );
  });

  it("creates the claims table, then enables and forces row-level security", async () => {
    const sql = await statements((runner) =>
      new AdminBroadcastDeliveries1720000022000().up(runner),
    );

    expect(sql).toHaveLength(3);
    const [create, enable, force] = sql;
    expect(create).toMatch(/^CREATE TABLE "admin_broadcast_deliveries" \(/);
    expect(enable).toBe(`ALTER TABLE "admin_broadcast_deliveries" ENABLE ROW LEVEL SECURITY`);
    expect(force).toBe(`ALTER TABLE "admin_broadcast_deliveries" FORCE ROW LEVEL SECURITY`);
  });

  it("keys one claim per (broadcast, user) and cascades deletes from both parents", async () => {
    const [create] = await statements((runner) =>
      new AdminBroadcastDeliveries1720000022000().up(runner),
    );

    // At most one push per user per broadcast: the composite primary key.
    expect(create).toContain(`PRIMARY KEY ("broadcast_id", "user_id")`);
    expect(create).toContain(
      `"broadcast_id" integer NOT NULL REFERENCES "admin_broadcasts"("id") ON DELETE CASCADE`,
    );
    expect(create).toContain(`"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE`);
    expect(create).toContain(`"delivered_at" TIMESTAMP NOT NULL DEFAULT now()`);
    // Additive only: nothing else in the schema is touched.
    expect(create).not.toMatch(/\bDROP\b|\bALTER\b/);
  });

  it("drops the table on revert, tolerating a half-applied up()", async () => {
    const sql = await statements((runner) =>
      new AdminBroadcastDeliveries1720000022000().down(runner),
    );
    expect(sql).toEqual([`DROP TABLE IF EXISTS "admin_broadcast_deliveries"`]);
  });

  it("stops before enabling RLS when the table cannot be created", async () => {
    const query = vi.fn().mockRejectedValueOnce(new Error('relation "users" does not exist'));
    await expect(
      new AdminBroadcastDeliveries1720000022000().up({ query } as unknown as QueryRunner),
    ).rejects.toThrow('relation "users" does not exist');
    expect(query).toHaveBeenCalledTimes(1);
  });
});
