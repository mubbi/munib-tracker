import { DataSource, type DataSourceOptions, EntityManager, type Repository } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryRateLimits } from "../common/durable-rate-limit";
import { SyncRecordEntity } from "../database/entities";
import { createInMemorySqliteOptions } from "../database/in-memory-sqlite.options";
import { buildMockAuthService } from "../test-support/auth";
import { buildAuthUser } from "../test-support/fixtures/user";
import type { SyncPushDto } from "./dto/sync.dto";
import { MAX_MULTI_RECORD_DATA_BYTES, MAX_QAZA_OPS_DATA_BYTES } from "./sync.limits";
import { resetSyncUsageCache, SyncService } from "./sync.service";
import { decodeSyncPullCursor } from "./sync-pull-cursor";

/**
 * Edge cases of SyncService that the main suites do not reach: the reset
 * cut-off carried across pages, the default page size of a cursor-only pull,
 * per-record size caps at their exact boundary, conflict read-back, and the
 * Postgres-only code paths (transactions and the server-stamp expression).
 */

let dataSource: DataSource;
let repo: Repository<SyncRecordEntity>;

function setup(source: DataSource = dataSource) {
  const service = new SyncService(source, buildMockAuthService(buildAuthUser()).asService());
  const push = (...changes: Record<string, unknown>[]) =>
    service.push("tok", { changes } as unknown as SyncPushDto);
  return { service, push };
}

/** A stored row of the default test user, written straight to the table. */
function seed(overrides: Partial<SyncRecordEntity> = {}): Promise<SyncRecordEntity> {
  return repo.save(
    repo.create({
      userId: buildAuthUser().userId,
      entity: "prayer_logs",
      recordId: "r",
      data: {},
      updatedAt: new Date("2026-05-20T00:00:00.000Z"),
      deletedAt: null,
      ...overrides,
    }),
  );
}

/** `{"note":"…"}` serialised to exactly `bytes` bytes. */
const noteOfBytes = (bytes: number) => ({ note: "x".repeat(bytes - '{"note":""}'.length) });

describe("SyncService edge cases", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-01T05:00:00.000Z"));
    resetMemoryRateLimits();
    resetSyncUsageCache();
    dataSource = new DataSource(
      createInMemorySqliteOptions([SyncRecordEntity]) as DataSourceOptions,
    );
    await dataSource.initialize();
    repo = dataSource.getRepository(SyncRecordEntity);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await dataSource.destroy();
  });

  describe("paged pull past a reset the device already has", () => {
    async function resetThenWrite() {
      const { service, push } = setup();
      const resetAt = new Date("2026-06-01T05:00:00.000Z");
      // "Reset app data" at 05:00 (marker stamped then).
      const marker = await seed({ entity: "data_reset", recordId: "data_reset" });
      await repo.update({ id: marker.id }, { updatedAt: resetAt, serverUpdatedAt: resetAt });

      // 06:00: three fresh records, plus one an old device re-pushed with an
      // edit time before the reset (superseded by it).
      vi.setSystemTime(new Date("2026-06-01T06:00:00.000Z"));
      await push(
        ...["fresh-1", "fresh-2", "fresh-3"].map((id) => ({
          entity: "prayer_logs",
          id,
          data: { status: "completed" },
          updatedAt: "2026-06-01T05:30:00.000Z",
        })),
        {
          entity: "prayer_logs",
          id: "superseded",
          data: { status: "completed" },
          updatedAt: "2026-06-01T04:00:00.000Z",
        },
      );
      vi.setSystemTime(new Date("2026-06-01T07:00:00.000Z"));
      return { service, resetAt };
    }

    it("carries the reset cut-off in the cursor and keeps it on every later page", async () => {
      const { service, resetAt } = await resetThenWrite();

      // Since 05:50: the 05:00 marker is outside the 2-minute overlap.
      const first = await service.pull("tok", "2026-06-01T05:50:00.000Z", { limit: 1 });
      expect(first.changes).toHaveLength(1);
      expect(first.nextCursor).toEqual(expect.any(String));
      expect(decodeSyncPullCursor(first.nextCursor as string)).toMatchObject({
        r: resetAt.getTime(),
        s: "2026-06-01T07:00:00.000Z",
      });

      const second = await service.pull("tok", undefined, { limit: 1, cursor: first.nextCursor });
      expect(second.changes).toHaveLength(1);
      expect(decodeSyncPullCursor(second.nextCursor as string).r).toBe(resetAt.getTime());

      const third = await service.pull("tok", undefined, { limit: 1, cursor: second.nextCursor });
      const ids = [...first.changes, ...second.changes, ...third.changes].map((c) => c.id);
      // Neither the marker nor what it superseded ever arrives.
      expect(ids.sort()).toEqual(["fresh-1", "fresh-2", "fresh-3"]);
      expect(third.nextCursor).toBeUndefined();
      // Every page repeats the first page's server time.
      expect(third.serverTime).toBe("2026-06-01T07:00:00.000Z");
    });

    it("pages with the default size when only a cursor is sent", async () => {
      const { service } = await resetThenWrite();
      const first = await service.pull("tok", "2026-06-01T05:50:00.000Z", { limit: 1 });

      // No limit: the default page (500) holds everything that is left.
      const rest = await service.pull("tok", undefined, { cursor: first.nextCursor });

      expect(rest.changes).toHaveLength(2);
      expect(rest.nextCursor).toBeUndefined();
      expect([...first.changes, ...rest.changes].map((c) => c.id).sort()).toEqual([
        "fresh-1",
        "fresh-2",
        "fresh-3",
      ]);
    });

    it("leaves the cut-off out of the cursor when no reset is involved", async () => {
      const { service, push } = setup();
      await push(
        { entity: "prayer_logs", id: "a", data: {}, updatedAt: "2026-05-31T00:00:00.000Z" },
        { entity: "prayer_logs", id: "b", data: {}, updatedAt: "2026-05-31T00:00:00.000Z" },
      );
      const first = await service.pull("tok", undefined, { limit: 1 });
      expect(decodeSyncPullCursor(first.nextCursor as string)).not.toHaveProperty("r");
    });
  });

  describe("per-record size caps", () => {
    it.each([
      ["prayer_logs", MAX_MULTI_RECORD_DATA_BYTES],
      ["zikr_progress", MAX_MULTI_RECORD_DATA_BYTES],
      ["qaza_entries", MAX_MULTI_RECORD_DATA_BYTES],
    ])("stores a %s record of exactly the cap and skips one byte more", async (entity, cap) => {
      const { push } = setup();
      const at = "2026-05-31T00:00:00.000Z";

      await expect(
        push(
          { entity, id: "at-cap", data: noteOfBytes(cap), updatedAt: at },
          { entity, id: "over-cap", data: noteOfBytes(cap + 1), updatedAt: at },
        ),
      ).resolves.toMatchObject({ accepted: 2, conflicts: [] });

      const stored = await repo.find();
      expect(stored.map((row) => row.recordId)).toEqual(["at-cap"]);
    });

    it("gives qaza_ops its own 512 KiB cap instead of the per-record 64 KiB", async () => {
      const { push } = setup();
      const at = "2026-05-31T00:00:00.000Z";

      await push({
        entity: "qaza_ops",
        id: "qaza_ops",
        data: noteOfBytes(MAX_QAZA_OPS_DATA_BYTES + 1),
        updatedAt: at,
      });
      expect(await repo.count()).toBe(0);

      await push({
        entity: "qaza_ops",
        id: "qaza_ops",
        data: noteOfBytes(MAX_QAZA_OPS_DATA_BYTES),
        updatedAt: at,
      });
      const [row] = await repo.find();
      expect(row?.entity).toBe("qaza_ops");
      expect(JSON.stringify(row?.data).length).toBe(MAX_QAZA_OPS_DATA_BYTES);
    });

    it("lets an ordinary single-record entity exceed the per-record cap", async () => {
      const { push } = setup();
      await push({
        entity: "settings",
        id: "settings",
        data: noteOfBytes(MAX_MULTI_RECORD_DATA_BYTES * 2),
        updatedAt: "2026-05-31T00:00:00.000Z",
      });
      expect(await repo.count()).toBe(1);
    });
  });

  describe("conflict read-back", () => {
    it("returns exactly the rejected records, not other rows sharing an entity or id", async () => {
      const { push } = setup();
      await seed({ entity: "prayer_logs", recordId: "a", data: { v: "stored-a" } });
      await seed({ entity: "zikr_progress", recordId: "b", data: { v: "stored-b" } });
      // Same entity as one rejected record and same id as the other: not a conflict.
      await seed({ entity: "prayer_logs", recordId: "b", data: { v: "bystander" } });

      const older = "2026-05-10T00:00:00.000Z";
      const result = await push(
        { entity: "prayer_logs", id: "a", data: { v: "old-a" }, updatedAt: older },
        { entity: "zikr_progress", id: "b", data: { v: "old-b" }, updatedAt: older },
      );

      expect(result.accepted).toBe(0);
      expect(
        result.conflicts.map((c) => [c.entity, c.id, (c.data as { v: string }).v]).sort(),
      ).toEqual([
        ["prayer_logs", "a", "stored-a"],
        ["zikr_progress", "b", "stored-b"],
      ]);
    });

    it("counts a rejected record whose row vanished before the read-back as accepted", async () => {
      const { push } = setup();
      await seed({ recordId: "gone", data: { v: "stored" } });
      // The read-back finds nothing, as if an account reset deleted the row in between.
      vi.spyOn(EntityManager.prototype, "find").mockResolvedValueOnce([]);

      await expect(
        push({
          entity: "prayer_logs",
          id: "gone",
          data: { v: "older" },
          updatedAt: "2026-05-10T00:00:00.000Z",
        }),
      ).resolves.toMatchObject({ accepted: 1, conflicts: [] });
      // The newer stored version was not overwritten.
      expect((await repo.findOneByOrFail({ recordId: "gone" })).data).toEqual({ v: "stored" });
    });
  });

  describe("on Postgres", () => {
    /** The SQLite data source, reporting itself as Postgres. */
    function postgresLike(): DataSource {
      return Object.create(dataSource, {
        options: { value: { ...dataSource.options, type: "postgres" } },
      }) as DataSource;
    }

    it("runs each push in its own data-source transaction (no SQLite queue)", async () => {
      const source = postgresLike();
      const transaction = vi.spyOn(source, "transaction");
      const { push } = setup(source);

      await expect(
        push({ entity: "prayer_logs", id: "a", data: {}, updatedAt: "2026-05-31T00:00:00.000Z" }),
      ).resolves.toMatchObject({ accepted: 1, conflicts: [] });

      expect(transaction).toHaveBeenCalledOnce();
      expect(await repo.count()).toBe(1);
    });

    it("orders a paged pull by the server stamp column itself", async () => {
      const source = postgresLike();
      const { service, push } = setup(source);
      await push({
        entity: "prayer_logs",
        id: "late-edit",
        data: {},
        updatedAt: "2026-05-31T00:00:00.000Z",
      });
      vi.setSystemTime(new Date("2026-06-01T05:10:00.000Z"));
      // Written later, edited earlier: the server stamp decides, not updatedAt.
      await push({
        entity: "prayer_logs",
        id: "early-edit",
        data: {},
        updatedAt: "2026-05-01T00:00:00.000Z",
      });

      const page = await service.pull("tok", undefined, { limit: 10 });

      expect(page.changes.map((c) => c.id)).toEqual(["late-edit", "early-edit"]);
      expect(page.nextCursor).toBeUndefined();
    });
  });
});
