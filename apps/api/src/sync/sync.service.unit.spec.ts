import { ForbiddenException } from "@nestjs/common";
import { DataSource, type DataSourceOptions, type Repository } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryRateLimits } from "../common/durable-rate-limit";
import { SyncRecordEntity } from "../database/entities";
import { createInMemorySqliteOptions } from "../database/in-memory-sqlite.options";
import { buildMockAuthService } from "../test-support/auth";
import { buildAuthUser } from "../test-support/fixtures/user";
import type { SyncPushDto } from "./dto/sync.dto";
import { resetSyncUsageCache, SyncService } from "./sync.service";

const NOW = "2026-06-01T00:00:00.000Z";

let dataSource: DataSource;
let repo: Repository<SyncRecordEntity>;

/** A stored row (written straight to the table, like an older API build would). */
function seed(overrides: Partial<SyncRecordEntity> = {}): Promise<SyncRecordEntity> {
  return repo.save(
    repo.create({
      userId: "user-1",
      entity: "settings",
      recordId: "s",
      data: {},
      updatedAt: new Date("2026-05-01T00:00:00.000Z"),
      deletedAt: null,
      ...overrides,
    }),
  );
}

function setup(user = buildAuthUser()) {
  const service = new SyncService(dataSource, buildMockAuthService(user).asService());
  const push = (...changes: Record<string, unknown>[]) =>
    service.push("tok", { changes } as unknown as SyncPushDto);
  const rows = () => repo.find({ order: { entity: "ASC", recordId: "ASC" } });
  const onlyRow = async () => {
    const all = await rows();
    expect(all).toHaveLength(1);
    return all[0] as SyncRecordEntity;
  };
  return { service, push, rows, onlyRow };
}

/** SQL statements issued while `run` executes (the SQLite driver has one shared runner). */
async function statementsOf(run: () => Promise<unknown>): Promise<string[]> {
  const spy = vi.spyOn(dataSource.createQueryRunner(), "query");
  try {
    await run();
    return spy.mock.calls.map((call) => String(call[0]));
  } finally {
    spy.mockRestore();
  }
}

const change = (overrides: Record<string, unknown> = {}) => ({
  entity: "settings",
  id: "s",
  data: {},
  updatedAt: "2026-05-15T00:00:00.000Z",
  ...overrides,
});

describe("SyncService (unit)", () => {
  beforeEach(async () => {
    // Only the clock is faked: the SQLite driver and its promises run for real.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    resetMemoryRateLimits();
    resetSyncUsageCache();
    dataSource = new DataSource(
      createInMemorySqliteOptions([SyncRecordEntity]) as DataSourceOptions,
    );
    await dataSource.initialize();
    repo = dataSource.getRepository(SyncRecordEntity);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await dataSource.destroy();
  });

  it("forbids guests", async () => {
    const { service } = setup(buildAuthUser({ accountType: "guest" }));
    await expect(service.pull("tok")).rejects.toBeInstanceOf(ForbiddenException);
  });

  describe("push", () => {
    it("skips changes with unparseable timestamps", async () => {
      const { push, rows } = setup();
      await push(change({ updatedAt: "not-a-date" }));
      await expect(rows()).resolves.toHaveLength(0);
    });

    it("skips a record id longer than the column instead of failing the batch", async () => {
      const { push, onlyRow } = setup();
      await expect(
        push(change({ id: "x".repeat(129) }), change({ id: "ok" })),
      ).resolves.toMatchObject({ accepted: 2, conflicts: [] });
      expect(await onlyRow()).toMatchObject({ recordId: "ok" });
    });

    it("counts skipped changes as accepted", async () => {
      const { push } = setup();
      await expect(push(change({ updatedAt: "not-a-date" }))).resolves.toMatchObject({
        accepted: 1,
        conflicts: [],
      });
    });

    it("skips a change with an unparseable deletedAt", async () => {
      const { push, rows } = setup();
      await expect(push(change({ deletedAt: "2026-02-31T00:00:00.000Z" }))).resolves.toMatchObject({
        accepted: 1,
        conflicts: [],
      });
      await expect(rows()).resolves.toHaveLength(0);
    });

    it.each([
      ["clamps far-future clocks to server time", "2027-01-01T00:00:00.000Z", NOW],
      ["keeps skews within five minutes", "2026-06-01T00:04:00.000Z", "2026-06-01T00:04:00.000Z"],
    ])("%s", async (_label, updatedAt, stored) => {
      const { push, onlyRow } = setup();
      await push(change({ updatedAt }));
      expect((await onlyRow()).updatedAt).toEqual(new Date(stored));
    });

    it.each([
      ["parses deletedAt", "2026-05-31T00:00:00.000Z", new Date("2026-05-31T00:00:00.000Z")],
      ["stores null without deletedAt", undefined, null],
    ])("%s", async (_label, deletedAt, expected) => {
      const { push, onlyRow } = setup();
      await push(change({ deletedAt }));
      expect((await onlyRow()).deletedAt).toEqual(expected);
    });

    it("overwrites an older stored row in place", async () => {
      const { push, onlyRow } = setup();
      const existing = await seed();
      await push(change({ data: { x: 1 } }));
      expect(await onlyRow()).toMatchObject({
        id: existing.id,
        userId: "user-1",
        recordId: "s",
        data: { x: 1 },
        updatedAt: new Date("2026-05-15T00:00:00.000Z"),
      });
    });

    it("clears deletedAt when a newer live version replaces a tombstone", async () => {
      const { push, onlyRow } = setup();
      await seed({ deletedAt: new Date("2026-05-01T00:00:00.000Z") });
      await push(change());
      expect((await onlyRow()).deletedAt).toBeNull();
    });

    it("writes a whole batch in a handful of statements, not a query per record", async () => {
      const { push, rows } = setup();
      await seed({ recordId: "r0" });
      const batch = Array.from({ length: 250 }, (_, index) => change({ id: `r${index}` }));
      const statements = await statementsOf(() => push(...batch));
      await expect(rows()).resolves.toHaveLength(250);
      // 250 records = 3 upsert statements (chunks of 100) + transaction + usage.
      expect(statements.filter((sql) => sql.startsWith("INSERT INTO"))).toHaveLength(3);
      expect(statements.length).toBeLessThanOrEqual(8);
    });

    it("ignores a stored row of another entity with the same record id", async () => {
      const { push, rows } = setup();
      const other = await seed({ entity: "qaza" });
      await push(change());
      const all = await rows();
      expect(all.map((row) => row.entity)).toEqual(["qaza", "settings"]);
      expect(all[1]?.id).not.toBe(other.id);
      expect(all[0]).toMatchObject({ id: other.id, updatedAt: other.updatedAt });
    });

    it("compares a repeated record in one batch against the earlier write", async () => {
      const { push, onlyRow } = setup();
      const out = await push(
        change({ updatedAt: "2026-05-20T00:00:00.000Z", data: { v: "newer" } }),
        change({ updatedAt: "2026-05-10T00:00:00.000Z", data: { v: "older" } }),
      );
      expect(out.accepted).toBe(1);
      expect(out.conflicts).toHaveLength(1);
      expect(out.conflicts[0]?.updatedAt).toBe("2026-05-20T00:00:00.000Z");
      expect(out.conflicts[0]?.data).toEqual({ v: "newer" });
      expect(await onlyRow()).toMatchObject({ data: { v: "newer" } });
    });

    it("lets a later change of the same record in one batch overwrite an older one", async () => {
      const { push, onlyRow } = setup();
      const out = await push(
        change({ updatedAt: "2026-05-10T00:00:00.000Z", data: { v: "first" } }),
        change({ updatedAt: "2026-05-20T00:00:00.000Z", data: { v: "second" } }),
        // Same timestamp: the later change in the request wins, as with stored rows.
        change({ updatedAt: "2026-05-20T00:00:00.000Z", data: { v: "third" } }),
      );
      expect(out).toMatchObject({ accepted: 3, conflicts: [] });
      expect(await onlyRow()).toMatchObject({
        data: { v: "third" },
        updatedAt: new Date("2026-05-20T00:00:00.000Z"),
      });
    });

    it("returns the stored row for every change of a record that lost to the database", async () => {
      const { push } = setup();
      await seed({ updatedAt: new Date("2026-05-30T00:00:00.000Z"), data: { v: "stored" } });
      const out = await push(
        change({ updatedAt: "2026-05-20T00:00:00.000Z" }),
        change({ updatedAt: "2026-05-10T00:00:00.000Z" }),
        change({ id: "other" }),
      );
      expect(out.accepted).toBe(1);
      expect(out.conflicts.map((record) => [record.id, record.updatedAt, record.data])).toEqual([
        ["s", "2026-05-30T00:00:00.000Z", { v: "stored" }],
        ["s", "2026-05-30T00:00:00.000Z", { v: "stored" }],
      ]);
      expect(await repo.count()).toBe(2);
      expect(await repo.findOneByOrFail({ recordId: "s" })).toMatchObject({
        data: { v: "stored" },
      });
    });

    it("inserts a new row when none exists", async () => {
      const { push, onlyRow } = setup();
      await push(change());
      expect(await onlyRow()).toMatchObject({
        userId: "user-1",
        entity: "settings",
        recordId: "s",
      });
    });

    it("stamps the server change cursor on insert and on every accepted overwrite", async () => {
      const { push, onlyRow } = setup();
      await push(change());
      expect((await onlyRow()).serverUpdatedAt).toEqual(new Date(NOW));

      vi.setSystemTime(new Date("2026-06-01T01:00:00.000Z"));
      await push(change({ updatedAt: "2026-05-16T00:00:00.000Z" }));
      expect((await onlyRow()).serverUpdatedAt).toEqual(new Date("2026-06-01T01:00:00.000Z"));

      // A rejected (older) change leaves the row and its cursor untouched.
      vi.setSystemTime(new Date("2026-06-01T02:00:00.000Z"));
      await push(change({ updatedAt: "2026-05-01T00:00:00.000Z" }));
      expect((await onlyRow()).serverUpdatedAt).toEqual(new Date("2026-06-01T01:00:00.000Z"));
    });

    it("ignores retired entities and drops their stored rows once per batch", async () => {
      const { push, rows } = setup();
      await seed({ entity: "white_days_checklist", recordId: "a" });
      await seed({ entity: "white_days_checklist", recordId: "old" });
      await seed({ entity: "reading_text_visibility", recordId: "reading_text_visibility" });
      await seed({ userId: "user-2", entity: "white_days_checklist", recordId: "a" });

      let out: Awaited<ReturnType<typeof push>> | undefined;
      const statements = await statementsOf(async () => {
        out = await push(
          change({ entity: "white_days_checklist", id: "a" }),
          change({ entity: "white_days_checklist", id: "b" }),
          change({ entity: "reading_text_visibility", id: "reading_text_visibility" }),
          change(),
        );
      });

      expect(out).toMatchObject({ accepted: 4, conflicts: [] });
      expect(statements.filter((sql) => sql.startsWith("DELETE"))).toHaveLength(2);
      // Only this user's retired rows are gone; nothing is stored for the retired changes.
      expect((await rows()).map((row) => [row.userId, row.entity])).toEqual([
        ["user-1", "settings"],
        ["user-2", "white_days_checklist"],
      ]);
    });

    it("rejects data_reset before anything in the batch is written", async () => {
      const { push, rows } = setup();
      await expect(
        push(change(), change({ entity: "data_reset", id: "data_reset" })),
      ).rejects.toThrow("data_reset is server-managed");
      await expect(rows()).resolves.toHaveLength(0);
    });
  });

  describe("pull", () => {
    it("returns every record of the user, oldest edit first, without since", async () => {
      const { service } = setup();
      await seed({ recordId: "b", updatedAt: new Date("2026-05-03T00:00:00.000Z") });
      await seed({ recordId: "a", updatedAt: new Date("2026-05-02T00:00:00.000Z") });
      await seed({ userId: "user-2", recordId: "z" });

      const out = await service.pull("tok");

      expect(out.changes.map((record) => record.id)).toEqual(["a", "b"]);
      expect(out).not.toHaveProperty("nextCursor");
    });

    it("maps records to DTOs with optional deletedAt", async () => {
      const { service } = setup();
      await seed({ data: { x: 1 }, deletedAt: new Date("2026-05-02T00:00:00.000Z") });
      await seed({ recordId: "t", updatedAt: new Date("2026-05-01T00:00:01.000Z") });

      const out = await service.pull("tok");

      expect(out.changes).toEqual([
        {
          entity: "settings",
          id: "s",
          data: { x: 1 },
          updatedAt: "2026-05-01T00:00:00.000Z",
          deletedAt: "2026-05-02T00:00:00.000Z",
        },
        {
          entity: "settings",
          id: "t",
          data: {},
          updatedAt: "2026-05-01T00:00:01.000Z",
          deletedAt: undefined,
        },
      ]);
    });

    it("never returns rows of a retired entity", async () => {
      const { service } = setup();
      await seed({ entity: "khushu_journal" });
      await seed({ entity: "white_days_checklist" });
      await seed({ recordId: "t" });
      const out = await service.pull("tok");
      expect(out.changes.map((record) => record.id)).toEqual(["t"]);
    });

    it("reports the server time", async () => {
      const { service } = setup();
      await expect(service.pull("tok")).resolves.toMatchObject({ serverTime: NOW });
    });
  });
});
