import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { AuthHardening1720000016000 } from "./1720000016000-AuthHardening";

function statements(run: (runner: QueryRunner) => Promise<void>): Promise<string[]> {
  const query = vi.fn(async () => undefined);
  return run({ query } as unknown as QueryRunner).then(() =>
    query.mock.calls.map((call) => String((call as unknown[])[0])),
  );
}

describe("AuthHardening migration", () => {
  it("adds only nullable columns so the previous build keeps working", async () => {
    const sql = await statements((runner) => new AuthHardening1720000016000().up(runner));
    const ddl = sql.join("\n");
    expect(ddl).toContain(`ADD COLUMN "deviceIdHash" varchar(64)`);
    expect(ddl).toContain(`ADD COLUMN "previousRefreshToken" varchar(64)`);
    expect(ddl).toContain(`ADD COLUMN "rotatedAt" TIMESTAMP`);
    expect(ddl).toContain(`ADD COLUMN "rotatedTokenSealed" varchar(255)`);
    expect(ddl).not.toMatch(/varchar\(\d+\) NOT NULL|TIMESTAMP NOT NULL/);
    // The legacy plaintext column is intentionally kept in this change.
    expect(ddl).not.toMatch(/DROP COLUMN "deviceId"/);
  });

  it("backfills the hash from the legacy plaintext device id", () => {
    expect(AuthHardening1720000016000.BACKFILL).toContain(
      `encode(sha256(convert_to("deviceId", 'UTF8')), 'hex')`,
    );
    expect(AuthHardening1720000016000.BACKFILL).toContain(`"deviceIdHash" IS NULL`);
  });

  it("reverts every column and index", async () => {
    const sql = await statements((runner) => new AuthHardening1720000016000().down(runner));
    const ddl = sql.join("\n");
    expect(ddl).toContain(`DROP COLUMN "deviceIdHash"`);
    expect(ddl).toContain(`DROP COLUMN "previousRefreshToken"`);
    expect(ddl).toContain(`DROP INDEX "IDX_users_deviceIdHash"`);
  });
});
