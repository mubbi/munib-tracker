import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { InAppNotificationPushedAt1720000025000 } from "./1720000025000-InAppNotificationPushedAt";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("InAppNotificationPushedAt migration", () => {
  it("adds a nullable column and a partial index over unpushed digest rows only", async () => {
    const sql = await statements((runner) =>
      new InAppNotificationPushedAt1720000025000().up(runner),
    );
    expect(sql[0]).toBe(`ALTER TABLE "in_app_notifications" ADD COLUMN "pushedAt" TIMESTAMP`);
    expect(sql[1]).toMatch(
      /"in_app_notifications_digest_unpushed_idx"[\s\S]*WHERE "pushedAt" IS NULL AND "dedupeKey" LIKE 'circle:digest:%'/,
    );
    expect(sql.join("\n")).not.toMatch(/UPDATE|NOT NULL DEFAULT/);
  });

  it("reverts the index and the column", async () => {
    const sql = await statements((runner) =>
      new InAppNotificationPushedAt1720000025000().down(runner),
    );
    expect(sql).toEqual([
      `DROP INDEX "in_app_notifications_digest_unpushed_idx"`,
      `ALTER TABLE "in_app_notifications" DROP COLUMN "pushedAt"`,
    ]);
  });
});
