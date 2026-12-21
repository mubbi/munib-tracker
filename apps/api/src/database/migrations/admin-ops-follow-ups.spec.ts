import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { AdminOpsFollowUps1720000082000 } from "./1720000082000-AdminOpsFollowUps";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("AdminOpsFollowUps migration", () => {
  it("adds nullable columns, the feedback status with a default, and the remote config table", async () => {
    const sql = await statements((runner) => new AdminOpsFollowUps1720000082000().up(runner));
    expect(sql).toHaveLength(6);
    expect(sql[0]).toContain(`ALTER TABLE "auth_sessions" ADD COLUMN "appVersion" varchar(32)`);
    expect(sql[0]).toContain(`ADD COLUMN "lastSeenAt" TIMESTAMP`);
    expect(sql[1]).toContain(`ADD COLUMN "status" varchar(16) NOT NULL DEFAULT 'new'`);
    expect(sql[2]).toBe(
      `CREATE INDEX "app_feedback_status_createdAt_idx" ON "app_feedback" ("status", "createdAt")`,
    );
    expect(sql[3]).toContain(`ADD COLUMN "adminReply" text, ADD COLUMN "repliedAt" TIMESTAMP`);
    expect(sql[4]).toBe(
      `CREATE INDEX "in_app_notifications_createdAt_idx" ON "in_app_notifications" ("createdAt")`,
    );
    expect(sql[5]).toContain(`CREATE TABLE "app_remote_config"`);
  });

  it("reverts in reverse order", async () => {
    const sql = await statements((runner) => new AdminOpsFollowUps1720000082000().down(runner));
    expect(sql[0]).toBe(`DROP TABLE "app_remote_config"`);
    expect(sql[1]).toBe(`DROP INDEX "in_app_notifications_createdAt_idx"`);
    expect(sql[3]).toBe(`DROP INDEX "app_feedback_status_createdAt_idx"`);
    expect(sql.at(-1)).toContain(`ALTER TABLE "auth_sessions" DROP COLUMN "lastSeenAt"`);
  });
});
