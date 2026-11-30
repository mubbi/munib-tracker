import type { QueryRunner } from "typeorm";
import { describe, expect, it, vi } from "vitest";

import { AuthHardening1720000016000 } from "./1720000016000-AuthHardening";
import { NullLegacyUserDeviceId1720000024000 as Migration } from "./1720000024000-NullLegacyUserDeviceId";

/** Runs `up` against a runner whose count query reports `unhashed` rows. */
async function runUp(unhashed: number | string | undefined) {
  const query = vi.fn(async (sql: string) =>
    sql === Migration.COUNT_UNHASHED && unhashed !== undefined ? [{ count: unhashed }] : undefined,
  );
  const result = await new Migration()
    .up({ query } as unknown as QueryRunner)
    .then(() => null)
    .catch((error: Error) => error);
  return { result, statements: query.mock.calls.map(([sql]) => sql) };
}

describe("NullLegacyUserDeviceId migration", () => {
  it("backfills missing hashes, verifies, then erases every plaintext device id - in that order", async () => {
    const { result, statements } = await runUp(0);
    expect(result).toBeNull();
    expect(statements).toEqual([Migration.BACKFILL, Migration.COUNT_UNHASHED, Migration.ERASE]);
  });

  it("hashes exactly like the AuthHardening backfill and only fills rows without a hash", () => {
    expect(Migration.BACKFILL).toBe(AuthHardening1720000016000.BACKFILL);
    expect(Migration.BACKFILL).toContain(`"deviceIdHash" IS NULL`);
  });

  it("erases all rows that still hold a plaintext id and nothing else", () => {
    expect(Migration.ERASE).toBe(
      `UPDATE "users" SET "deviceId" = NULL WHERE "deviceId" IS NOT NULL`,
    );
    // The column stays for one more release (rollback safety); no DDL here.
    expect([Migration.BACKFILL, Migration.COUNT_UNHASHED, Migration.ERASE].join("\n")).not.toMatch(
      /DROP|ALTER/i,
    );
  });

  it.each([[3], ["2"]])(
    "refuses to erase while %j row(s) would lose their only lookup key",
    async (unhashed) => {
      const { result, statements } = await runUp(unhashed);
      expect(result).toBeInstanceOf(Error);
      expect(result?.message).toContain(`${unhashed} users row(s)`);
      expect(statements).not.toContain(Migration.ERASE);
    },
  );

  it("counts rows with a missing hash and rows whose hash does not match the id", () => {
    expect(Migration.COUNT_UNHASHED).toContain(`"deviceIdHash" IS NULL`);
    expect(Migration.COUNT_UNHASHED).toContain(
      `"deviceIdHash" <> encode(sha256(convert_to("deviceId", 'UTF8')), 'hex')`,
    );
  });

  it("tolerates a driver that returns no rows for the count", async () => {
    const { result, statements } = await runUp(undefined);
    expect(result).toBeNull();
    expect(statements).toContain(Migration.ERASE);
  });

  it("has nothing to restore on down", async () => {
    await expect(new Migration().down()).resolves.toBeUndefined();
  });
});
