import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { RemoteConfigRls1720000083000 } from "./1720000083000-RemoteConfigRls";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("RemoteConfigRls migration", () => {
  it("enables and forces RLS on the remote config table only", async () => {
    const sql = await statements((runner) => new RemoteConfigRls1720000083000().up(runner));
    expect(sql).toEqual([
      `ALTER TABLE "app_remote_config" ENABLE ROW LEVEL SECURITY`,
      `ALTER TABLE "app_remote_config" FORCE ROW LEVEL SECURITY`,
    ]);
  });

  it("reverts in reverse order", async () => {
    const sql = await statements((runner) => new RemoteConfigRls1720000083000().down(runner));
    expect(sql).toEqual([
      `ALTER TABLE "app_remote_config" NO FORCE ROW LEVEL SECURITY`,
      `ALTER TABLE "app_remote_config" DISABLE ROW LEVEL SECURITY`,
    ]);
  });
});
