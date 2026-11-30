import { DataSource, In } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthService } from "../auth/auth.service";
import { AuthProvider } from "../auth/dto/auth.dto";
import { resetMemoryRateLimits } from "../common/durable-rate-limit";
import { SyncRecordEntity } from "../database/entities";
import type { SyncPullResponseDto, SyncRecordDto } from "./dto/sync.dto";
import { resetSyncUsageCache, SyncService } from "./sync.service";

describe("SyncService", () => {
  let authService: AuthService;
  let syncService: SyncService;
  let dataSource: DataSource;

  beforeEach(async () => {
    resetMemoryRateLimits();
    resetSyncUsageCache();
    const module = await createAuthTestingModule([SyncService]);
    authService = module.get(AuthService);
    syncService = module.get(SyncService);
    dataSource = module.get(DataSource);
  });

  it("blocks guest accounts from syncing", async () => {
    const guest = await authService.createGuestSession({});

    await expect(syncService.pull(guest.accessToken)).rejects.toThrow(
      "Cloud sync is disabled for guest accounts",
    );
  });

  it("accepts pushed changes for authenticated users", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });

    const response = await syncService.push(session.accessToken, {
      changes: [
        {
          entity: "prayer_logs",
          id: "log-1",
          data: { completed: true },
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect(response.accepted).toBe(1);
    expect(response.conflicts).toHaveLength(0);
  });

  it("skips an invalid vault / ayah-notes record without failing the rest of the batch (H2)", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    const at = "2026-01-01T00:00:00.000Z";

    await syncService.push(session.accessToken, {
      changes: [
        // Plaintext where ciphertext is required, and an oversized notes blob.
        {
          entity: "vault_debts",
          id: "vault_debts",
          data: { value: { note: "Zaid" } },
          updatedAt: at,
        },
        {
          entity: "quran_notes",
          id: "quran_notes",
          data: { value: { n1: { id: "n1" } } },
          updatedAt: at,
        },
        {
          entity: "fasting",
          id: "fasting",
          data: { value: { "2026-03-01": "fasted" } },
          updatedAt: at,
        },
      ],
    });

    const pulled = await syncService.pull(session.accessToken);
    expect(pulled.changes.map((change) => change.entity)).toEqual(["fasting"]);
  });

  it("rejects client-written reset markers", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });

    await expect(
      syncService.push(session.accessToken, {
        changes: [
          {
            entity: "data_reset",
            id: "data_reset",
            data: { resetAt: "2026-01-01T00:00:00.000Z" },
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      }),
    ).rejects.toThrow("data_reset is server-managed");
  });

  it("rejects an older change as a conflict and returns the newer stored record", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });

    // Store the authoritative (newer) version first.
    await syncService.push(session.accessToken, {
      changes: [
        {
          entity: "prayer_logs",
          id: "log-conflict",
          data: { status: "completed" },
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    });

    // A stale change with an older updatedAt loses last-write-wins.
    const response = await syncService.push(session.accessToken, {
      changes: [
        {
          entity: "prayer_logs",
          id: "log-conflict",
          data: { status: "missed" },
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect(response.accepted).toBe(0);
    expect(response.conflicts).toHaveLength(1);
    expect(response.conflicts[0]?.id).toBe("log-conflict");
    expect(response.conflicts[0]?.data.status).toBe("completed");
    expect(response.conflicts[0]?.updatedAt).toBe("2026-01-02T00:00:00.000Z");
  });

  it("pull(since) returns what the server wrote after the cursor, whatever the record's updatedAt", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    // The receiving device's cursor: the server time of its last pull.
    const cursor = (await syncService.pull(session.accessToken)).serverTime;

    await syncService.push(session.accessToken, {
      changes: [
        {
          entity: "prayer_logs",
          id: "old-record",
          data: { status: "completed" },
          // Edited long before the cursor, pushed after it.
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          entity: "prayer_logs",
          id: "new-record",
          data: { status: "completed" },
          updatedAt: "2026-03-01T00:00:00.000Z",
        },
      ],
    });

    const pulled = await syncService.pull(session.accessToken, cursor);

    expect(pulled.changes.map((change) => change.id)).toEqual(["old-record", "new-record"]);
  });

  it("pull(since) leaves out records the server wrote before the cursor", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    await syncService.push(session.accessToken, {
      changes: [
        {
          entity: "prayer_logs",
          id: "already-pulled",
          data: { status: "completed" },
          // A future-dated edit must not make the record look new forever.
          updatedAt: new Date(Date.now() + 60_000).toISOString(),
        },
      ],
    });

    // A cursor well past the write (and past the overlap margin).
    const later = new Date(Date.now() + 60 * 60_000).toISOString();
    const pulled = await syncService.pull(session.accessToken, later);

    expect(pulled.changes).toHaveLength(0);
  });

  describe("D46 — private fields never stored or returned in plaintext", () => {
    const at = "2026-11-24T00:00:00.000Z";

    it("strips the excused reasons and rounds the location on push", async () => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      await syncService.push(session.accessToken, {
        changes: [
          {
            entity: "preferences",
            id: "preferences",
            data: { locale: "en", activeExcusedReason: "hayd" },
            updatedAt: at,
          },
          {
            entity: "prayer_logs",
            id: "fajr::2026-11-24",
            data: { prayerId: "fajr", isExcused: true, excusedReason: "nifas" },
            updatedAt: at,
          },
          {
            entity: "location",
            id: "location",
            data: { value: { latitude: 24.894812, longitude: 91.871534, label: "Sylhet" } },
            updatedAt: at,
          },
        ],
      });

      const stored = await dataSource
        .getRepository(SyncRecordEntity)
        .find({ where: { userId: session.userId } });
      const raw = JSON.stringify(stored.map((row) => row.data));
      expect(raw).not.toContain("hayd");
      expect(raw).not.toContain("nifas");
      expect(raw).not.toContain("24.894812");
      const location = stored.find((row) => row.entity === "location");
      expect(location?.data).toEqual({
        value: { latitude: 24.89, longitude: 91.87, label: "Sylhet" },
      });
      const log = stored.find((row) => row.entity === "prayer_logs");
      expect(log?.data).toEqual({ prayerId: "fajr", isExcused: true });
    });

    it.each(["khushu_journal", "reading_text_visibility", "white_days_checklist"] as const)(
      "accepts the retired %s entity but stores nothing and drops old rows",
      async (entity) => {
        const session = await authService.completeOAuth(AuthProvider.Google, {
          code: "oauth-code",
        });
        const repo = dataSource.getRepository(SyncRecordEntity);
        // A row written by an older release.
        await repo.save(
          repo.create({
            userId: session.userId,
            entity,
            recordId: entity,
            data: { value: { k: { note: "private reflection" } } },
            updatedAt: new Date(at),
          }),
        );
        expect((await syncService.pull(session.accessToken)).changes).toHaveLength(0);

        // An old client's batch mixes a retired entity with live ones.
        const response = await syncService.push(session.accessToken, {
          changes: [
            {
              entity,
              id: entity,
              data: { value: { k: { note: "private reflection" } } },
              updatedAt: at,
            },
            { entity: "fasting", id: "fasting", data: { value: {} }, updatedAt: at },
          ],
        });

        expect(response).toMatchObject({ accepted: 2, conflicts: [] });
        const rows = await repo.find({ where: { userId: session.userId } });
        expect(rows.map((row) => row.entity)).toEqual(["fasting"]);
      },
    );

    it("strips plaintext from rows stored before D46 when they are pulled", async () => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      const repo = dataSource.getRepository(SyncRecordEntity);
      await repo.save(
        repo.create({
          userId: session.userId,
          entity: "preferences",
          recordId: "preferences",
          data: { locale: "en", activeExcusedReason: "hayd" },
          updatedAt: new Date(at),
        }),
      );

      const pulled = await syncService.pull(session.accessToken);

      expect(pulled.changes[0]?.data).toEqual({ locale: "en" });
    });

    it("accepts the new vault entities as ciphertext only", async () => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      const repo = dataSource.getRepository(SyncRecordEntity);
      await syncService.push(session.accessToken, {
        changes: [
          {
            entity: "vault_excused",
            id: "vault_excused",
            data: { value: { reason: "hayd" } },
            updatedAt: at,
          },
          { entity: "vault_khushu", id: "vault_khushu", data: { value: null }, updatedAt: at },
        ],
      });
      const rows = await repo.find({ where: { userId: session.userId } });
      expect(rows.map((row) => row.entity)).toEqual(["vault_khushu"]);
    });
  });

  describe("server change cursor (DB-1)", () => {
    const signIn = async () =>
      (await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" })).accessToken;
    const at = (iso: string) => vi.setSystemTime(new Date(iso));
    const log = (id: string, updatedAt: string, extra: Partial<SyncRecordDto> = {}) =>
      ({
        entity: "prayer_logs",
        id,
        data: { prayerId: "fajr", date: "2026-06-01", status: "completed" },
        updatedAt,
        ...extra,
      }) as SyncRecordDto;

    beforeEach(() => {
      // Only the clock: tokens, cursors and the SQLite row stamps all follow it.
      vi.useFakeTimers({ toFake: ["Date"] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("delivers an edit made offline before another device's last pull but pushed after it", async () => {
      // 06:00 the tablet syncs: its cursor is the server time of that pull.
      at("2026-06-01T06:00:00.000Z");
      const tabletCursor = (await syncService.pull(await signIn())).serverTime;
      expect(tabletCursor).toBe("2026-06-01T06:00:00.000Z");

      // 07:00 the phone comes online and pushes the Fajr it logged offline at 05:10.
      at("2026-06-01T07:00:00.000Z");
      const pushed = await syncService.push(await signIn(), {
        changes: [log("fajr::2026-06-01", "2026-06-01T05:10:00.000Z")],
      });
      expect(pushed).toMatchObject({ accepted: 1, conflicts: [] });

      // 07:05 the tablet pulls with its 06:00 cursor and gets the 05:10 edit.
      at("2026-06-01T07:05:00.000Z");
      const pulled = await syncService.pull(await signIn(), tabletCursor);
      expect(pulled.changes).toEqual([
        expect.objectContaining({
          id: "fajr::2026-06-01",
          updatedAt: "2026-06-01T05:10:00.000Z",
        }),
      ]);
      // LWW still runs on the device clock: the stored updatedAt is untouched.
      const row = await dataSource
        .getRepository(SyncRecordEntity)
        .findOneByOrFail({ recordId: "fajr::2026-06-01" });
      expect(row.updatedAt).toEqual(new Date("2026-06-01T05:10:00.000Z"));
      expect(row.serverUpdatedAt).toEqual(new Date("2026-06-01T07:00:00.000Z"));

      // Once the cursor is past the write (and the overlap), it is not sent again.
      at("2026-06-01T07:30:00.000Z");
      const again = await syncService.pull(await signIn(), pulled.serverTime);
      expect(again.changes).toHaveLength(0);
    });

    it("delivers a deletion made offline before another device's last pull", async () => {
      at("2026-06-01T05:00:00.000Z");
      await syncService.push(await signIn(), {
        changes: [log("fajr::2026-06-01", "2026-06-01T05:00:00.000Z")],
      });
      at("2026-06-01T06:00:00.000Z");
      const tabletCursor = (await syncService.pull(await signIn())).serverTime;

      // Deleted offline at 05:30, pushed at 07:00.
      at("2026-06-01T07:00:00.000Z");
      await syncService.push(await signIn(), {
        changes: [
          log("fajr::2026-06-01", "2026-06-01T05:30:00.000Z", {
            data: { prayerId: "fajr", date: "2026-06-01" },
            deletedAt: "2026-06-01T05:30:00.000Z",
          }),
        ],
      });

      at("2026-06-01T07:05:00.000Z");
      const pulled = await syncService.pull(await signIn(), tabletCursor);
      expect(pulled.changes).toEqual([
        {
          entity: "prayer_logs",
          id: "fajr::2026-06-01",
          data: { prayerId: "fajr", date: "2026-06-01" },
          updatedAt: "2026-06-01T05:30:00.000Z",
          deletedAt: "2026-06-01T05:30:00.000Z",
        },
      ]);
    });

    it("re-sends rows stamped just before the cursor (commit-visibility overlap)", async () => {
      at("2026-06-01T05:50:00.000Z");
      await syncService.push(await signIn(), {
        changes: [log("outside-overlap", "2026-06-01T05:50:00.000Z")],
      });
      // Stamped at 05:59:30 but, say, committed after a pull that reported 06:00:00.
      at("2026-06-01T05:59:30.000Z");
      await syncService.push(await signIn(), {
        changes: [log("inside-overlap", "2026-06-01T05:59:30.000Z")],
      });

      at("2026-06-01T06:00:10.000Z");
      const pulled = await syncService.pull(await signIn(), "2026-06-01T06:00:00.000Z");

      expect(pulled.changes.map((change) => change.id)).toEqual(["inside-overlap"]);
    });

    it("reports the server time read before the query as the next cursor", async () => {
      at("2026-06-01T06:00:00.000Z");
      const token = await signIn();
      const runner = dataSource.createQueryRunner();
      const query = runner.query.bind(runner) as (...args: unknown[]) => Promise<unknown>;
      // The clock moves while the records are read: the cursor must not move with it.
      const spy = vi.spyOn(runner, "query").mockImplementation(async (...args: unknown[]) => {
        if (String(args[0]).includes("sync_records")) at("2026-06-01T06:00:05.000Z");
        return query(...args);
      });

      const pulled = await syncService.pull(token);
      spy.mockRestore();

      expect(pulled.serverTime).toBe("2026-06-01T06:00:00.000Z");
    });
  });

  describe("reset marker and the overlap", () => {
    const RESET_BODY = { confirmation: "RESET" as const };
    const fresh = (id: string): SyncRecordDto => ({
      entity: "prayer_logs",
      id,
      data: { status: "completed" },
      // After the reset on any clock in this test.
      updatedAt: new Date(Date.now() + 2_000).toISOString(),
    });

    async function resetAccount() {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      const token = session.accessToken;
      const before = new Date(Date.now() - 60_000).toISOString();
      await syncService.push(token, {
        changes: [
          {
            entity: "prayer_logs",
            id: "before-reset",
            data: { status: "completed" },
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      });
      await authService.resetAppData(token, RESET_BODY);
      return { token, before };
    }

    it("single-response pulls get the marker once, never again through the overlap", async () => {
      const { token, before } = await resetAccount();

      // A device that has not seen the reset: marker + the tombstoned rows.
      const first = await syncService.pull(token, before);
      expect(first.changes.map((change) => change.entity).sort()).toEqual([
        "data_reset",
        "prayer_logs",
      ]);

      // Its next pull is inside the overlap window of the reset. Builds without
      // paging wipe the device on every marker, so it must not come back, and
      // neither do the rows the reset superseded.
      await syncService.push(token, { changes: [fresh("after-reset")] });
      const second = await syncService.pull(token, first.serverTime);
      expect(second.changes.map((change) => change.id)).toEqual(["after-reset"]);
    });

    it("paged pulls get the marker through the overlap, with what it superseded", async () => {
      const { token } = await resetAccount();
      const justAfterReset = new Date().toISOString();

      const paged = await syncService.pull(token, justAfterReset, { limit: 100 });

      expect(paged.changes.map((change) => change.entity).sort()).toEqual([
        "data_reset",
        "prayer_logs",
      ]);
    });

    it("paged pulls past the overlap skip the marker and what it superseded", async () => {
      const { token } = await resetAccount();
      await syncService.push(token, { changes: [fresh("after-reset")] });
      const repository = dataSource.getRepository(SyncRecordEntity);
      // The reset happened an hour ago; one superseded row was rewritten since
      // (e.g. by a data migration) without changing its updatedAt.
      const hourAgo = new Date(Date.now() - 60 * 60_000);
      await repository.update(
        { entity: "data_reset" },
        { updatedAt: hourAgo, serverUpdatedAt: hourAgo },
      );
      await repository.update(
        { recordId: "before-reset" },
        { updatedAt: hourAgo, deletedAt: hourAgo, serverUpdatedAt: new Date() },
      );

      const cursor = new Date(Date.now() - 10 * 60_000).toISOString();
      const paged = await syncService.pull(token, cursor, { limit: 100 });

      expect(paged.changes.map((change) => change.id)).toEqual(["after-reset"]);
    });
  });

  describe("push is race-safe (DB-3)", () => {
    const change = (updatedAt: string, v: string): SyncRecordDto => ({
      entity: "qaza_entries",
      id: "fajr",
      data: { v },
      updatedAt,
    });

    it.each([
      ["newer first", ["2026-02-02T00:00:00.000Z", "2026-02-01T00:00:00.000Z"]],
      ["older first", ["2026-02-01T00:00:00.000Z", "2026-02-02T00:00:00.000Z"]],
    ])("keeps the newer of two concurrent pushes of one record (%s)", async (_label, stamps) => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      await syncService.push(session.accessToken, {
        changes: [change("2026-01-01T00:00:00.000Z", "stored")],
      });

      const results = await Promise.all(
        stamps.map((updatedAt) =>
          syncService.push(session.accessToken, { changes: [change(updatedAt, updatedAt)] }),
        ),
      );

      const rows = await dataSource
        .getRepository(SyncRecordEntity)
        .find({ where: { userId: session.userId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.data).toEqual({ v: "2026-02-02T00:00:00.000Z" });
      expect(rows[0]?.updatedAt).toEqual(new Date("2026-02-02T00:00:00.000Z"));
      // Whoever lost was told so, with the version that won.
      for (const conflict of results.flatMap((result) => result.conflicts)) {
        expect(conflict.updatedAt).toBe("2026-02-02T00:00:00.000Z");
      }
      const accepted = results.reduce((total, result) => total + result.accepted, 0);
      expect(accepted).toBeGreaterThanOrEqual(1);
    });

    it("survives many concurrent first inserts of the same record", async () => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      const stamps = Array.from(
        { length: 12 },
        (_, index) => `2026-02-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
      );
      // Shuffled so the newest is neither first nor last.
      const order = [5, 11, 0, 8, 3, 10, 1, 7, 2, 9, 4, 6].map((index) => stamps[index] as string);

      const results = await Promise.all(
        order.map((updatedAt) =>
          syncService.push(session.accessToken, {
            changes: [change(updatedAt, updatedAt), { ...change(updatedAt, "x"), id: updatedAt }],
          }),
        ),
      );

      const repository = dataSource.getRepository(SyncRecordEntity);
      const winner = await repository.findOneByOrFail({ userId: session.userId, recordId: "fajr" });
      expect(winner.data).toEqual({ v: "2026-02-12T00:00:00.000Z" });
      expect(await repository.countBy({ userId: session.userId })).toBe(13);
      expect(results.every((result) => result.accepted + result.conflicts.length === 2)).toBe(true);
    });

    it("rolls the whole batch back when a statement fails", async () => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      const runner = dataSource.createQueryRunner();
      const query = runner.query.bind(runner) as (...args: unknown[]) => Promise<unknown>;
      let inserts = 0;
      const spy = vi.spyOn(runner, "query").mockImplementation(async (...args: unknown[]) => {
        if (String(args[0]).startsWith("INSERT INTO") && ++inserts === 2) {
          throw new Error("connection lost");
        }
        return query(...args);
      });

      const changes = Array.from({ length: 150 }, (_, index) => ({
        ...change("2026-02-01T00:00:00.000Z", "x"),
        id: `r${index}`,
      }));
      await expect(syncService.push(session.accessToken, { changes })).rejects.toThrow(
        "connection lost",
      );
      spy.mockRestore();

      expect(
        await dataSource.getRepository(SyncRecordEntity).countBy({ userId: session.userId }),
      ).toBe(0);
    });
  });

  describe("paged pull", () => {
    async function seedAccount(count: number) {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      await syncService.push(session.accessToken, {
        changes: Array.from({ length: count }, (_, index) => ({
          entity: "zikr_progress" as const,
          id: `z${String(index).padStart(3, "0")}`,
          data: { count: index },
          updatedAt: "2026-02-01T00:00:00.000Z",
        })),
      });
      return session;
    }

    async function pullAll(token: string, since: string | undefined, limit: number) {
      const pages: SyncPullResponseDto[] = [];
      let cursor: string | undefined;
      do {
        const page = await syncService.pull(token, since, { limit, cursor });
        pages.push(page);
        cursor = page.nextCursor;
      } while (cursor);
      return pages;
    }

    it("round-trips every record exactly once across pages", async () => {
      // 25 rows written by one statement share a server stamp: the id breaks ties.
      const session = await seedAccount(25);

      const pages = await pullAll(session.accessToken, undefined, 10);

      expect(pages.map((page) => page.changes.length)).toEqual([10, 10, 5]);
      const ids = pages.flatMap((page) => page.changes.map((change) => change.id));
      expect(new Set(ids).size).toBe(25);
      expect([...ids].sort()).toEqual(
        Array.from({ length: 25 }, (_, index) => `z${String(index).padStart(3, "0")}`),
      );
      // One cursor for the whole pull: the first page's server time.
      expect(new Set(pages.map((page) => page.serverTime)).size).toBe(1);
      expect(pages.at(-1)).not.toHaveProperty("nextCursor");
    });

    it("returns no nextCursor when the page holds everything", async () => {
      const session = await seedAccount(10);
      const page = await syncService.pull(session.accessToken, undefined, { limit: 10 });
      expect(page.changes).toHaveLength(10);
      expect(page).not.toHaveProperty("nextCursor");
    });

    it("pages a delta pull from the since cursor", async () => {
      const session = await seedAccount(4);
      const repository = dataSource.getRepository(SyncRecordEntity);
      // Two of the rows were written long ago.
      await repository.update(
        { userId: session.userId, recordId: In(["z000", "z001"]) },
        { serverUpdatedAt: new Date(Date.now() - 60 * 60_000) },
      );

      const since = new Date(Date.now() - 60_000).toISOString();
      const pages = await pullAll(session.accessToken, since, 1);

      expect(pages.flatMap((page) => page.changes.map((change) => change.id)).sort()).toEqual([
        "z002",
        "z003",
      ]);
    });

    it("delivers a record rewritten during the pull again instead of skipping it", async () => {
      const session = await seedAccount(6);
      const first = await syncService.pull(session.accessToken, undefined, { limit: 3 });
      const seen = first.changes.map((change) => change.id);

      // Another device rewrites one record of the first page and one not yet sent.
      const pending = ["z000", "z001", "z002", "z003", "z004", "z005"].find(
        (id) => !seen.includes(id),
      ) as string;
      await new Promise((resolve) => setTimeout(resolve, 5));
      await syncService.push(session.accessToken, {
        changes: [seen[0] as string, pending].map((id) => ({
          entity: "zikr_progress" as const,
          id,
          data: { count: 99 },
          updatedAt: "2026-02-02T00:00:00.000Z",
        })),
      });

      const rest: SyncRecordDto[] = [];
      let cursor = first.nextCursor;
      while (cursor) {
        const page = await syncService.pull(session.accessToken, undefined, { limit: 3, cursor });
        rest.push(...page.changes);
        cursor = page.nextCursor;
      }

      const latest = new Map([...first.changes, ...rest].map((change) => [change.id, change]));
      expect(latest.size).toBe(6);
      expect(latest.get(seen[0] as string)?.data).toEqual({ count: 99 });
      expect(latest.get(pending)?.data).toEqual({ count: 99 });
    });

    it("keeps paging exact across rows stamped by the database and by the service", async () => {
      const session = await seedAccount(3);
      const repository = dataSource.getRepository(SyncRecordEntity);
      // Written without the service (second precision on SQLite), like "Reset app data".
      for (const recordId of ["direct-a", "direct-b", "direct-c"]) {
        await repository.save(
          repository.create({
            userId: session.userId,
            entity: "zikr_progress",
            recordId,
            data: {},
            updatedAt: new Date("2026-02-01T00:00:00.000Z"),
          }),
        );
      }

      const pages = await pullAll(session.accessToken, undefined, 1);

      const ids = pages.flatMap((page) => page.changes.map((change) => change.id));
      expect(ids).toHaveLength(6);
      expect(new Set(ids).size).toBe(6);
    });

    it("rejects a malformed cursor with 400", async () => {
      const session = await seedAccount(1);
      await expect(
        syncService.pull(session.accessToken, undefined, { cursor: "not-a-cursor" }),
      ).rejects.toThrow("Invalid sync cursor");
    });

    it("never pages rows of another account, whatever the cursor says", async () => {
      const owner = await seedAccount(3);
      const other = await authService.completeOAuth(AuthProvider.Facebook, { code: "oauth-code" });
      expect(other.userId).not.toBe(owner.userId);
      const first = await syncService.pull(owner.accessToken, undefined, { limit: 1 });

      const page = await syncService.pull(other.accessToken, undefined, {
        limit: 10,
        cursor: first.nextCursor,
      });

      expect(page.changes).toHaveLength(0);
    });
  });

  describe("old-client request shape", () => {
    it("answers a since-only pull with one response and no paging fields", async () => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      await syncService.push(session.accessToken, {
        changes: Array.from({ length: 500 }, (_, index) => ({
          entity: "zikr_progress" as const,
          id: `z${index}`,
          data: { count: index },
          updatedAt: "2026-02-01T00:00:00.000Z",
        })),
      });
      const since = new Date(Date.now() - 60_000).toISOString();

      const pulled = await syncService.pull(session.accessToken, since);

      expect(Object.keys(pulled).sort()).toEqual(["changes", "serverTime"]);
      expect(pulled.changes).toHaveLength(500);
      expect(Object.keys(pulled.changes[0] ?? {}).sort()).toEqual([
        "data",
        "deletedAt",
        "entity",
        "id",
        "updatedAt",
      ]);
    });

    it("keeps the push response shape", async () => {
      const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
      const response = await syncService.push(session.accessToken, {
        changes: [
          {
            entity: "prayer_logs",
            id: "log-1",
            data: { completed: true },
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      });
      expect(Object.keys(response).sort()).toEqual(["accepted", "conflicts", "serverTime"]);
      expect(Number.isNaN(Date.parse(response.serverTime))).toBe(false);
    });
  });

  it("takes the fasting-debt days only as a vault envelope (D78, amended)", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    const at = "2026-11-30T00:00:00.000Z";
    const envelope = {
      v: 1,
      alg: "A256GCM",
      keyId: "0123456789abcdef",
      iv: "AAAAAAAAAAAAAAAA",
      ct: "QUJDREVGR0g=",
      updatedAt: at,
    };

    await syncService.push(session.accessToken, {
      changes: [
        // Plaintext days are refused like any other non-envelope vault payload.
        {
          entity: "vault_fastingdebt",
          id: "plaintext",
          data: { value: { items: { "2026-02-18|op": { date: "2026-02-18" } } } },
          updatedAt: at,
        },
        {
          entity: "vault_fastingdebt",
          id: "vault_fastingdebt",
          data: { value: envelope },
          updatedAt: at,
        },
      ],
    });

    const rows = await dataSource
      .getRepository(SyncRecordEntity)
      .find({ where: { userId: session.userId } });
    expect(rows.map((row) => row.recordId)).toEqual(["vault_fastingdebt"]);
    expect(JSON.stringify(rows.map((row) => row.data))).not.toContain("2026-02-18");
  });

  it("stores the Qaza operation log (D78) and skips one that was never folded", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    const op = (index: number) => ({
      id: `device-${index}`,
      key: "fajr",
      kind: "add",
      amount: 1,
      at: "2026-11-30T00:00:00.000Z",
      deviceId: "0123456789abcdef01234567",
    });
    const log = (count: number) => ({
      value: { v: 1, ops: Array.from({ length: count }, (_, index) => op(index)) },
    });

    // A full client log (2,000 operations) fits; the cap is 512 KiB.
    const accepted = await syncService.push(session.accessToken, {
      changes: [
        {
          entity: "qaza_ops",
          id: "qaza_ops",
          data: log(2_000),
          updatedAt: "2026-11-30T00:00:00.000Z",
        },
      ],
    });
    expect(accepted).toMatchObject({ accepted: 1, conflicts: [] });
    const pulled = await syncService.pull(session.accessToken);
    expect(pulled.changes.map((change) => change.entity)).toEqual(["qaza_ops"]);
    expect(
      (pulled.changes[0]?.data as { value: { ops: unknown[] } } | undefined)?.value.ops,
    ).toHaveLength(2_000);

    // Four times that is over the cap: skipped, and the stored log is untouched.
    await syncService.push(session.accessToken, {
      changes: [
        {
          entity: "qaza_ops",
          id: "qaza_ops",
          data: log(8_000),
          updatedAt: "2026-11-30T00:00:01.000Z",
        },
      ],
    });
    const after = await syncService.pull(session.accessToken);
    expect(
      (after.changes[0]?.data as { value: { ops: unknown[] } } | undefined)?.value.ops,
    ).toHaveLength(2_000);
  });

  it("skips an oversized per-record payload without failing the batch", async () => {
    const session = await authService.completeOAuth(AuthProvider.Google, { code: "oauth-code" });
    const at = "2026-01-01T00:00:00.000Z";

    const response = await syncService.push(session.accessToken, {
      changes: [
        // 70 KB in a per-record entity (real rows are under 1 KB; the cap is 64 KiB).
        {
          entity: "prayer_logs",
          id: "huge",
          data: { note: "x".repeat(70 * 1024) },
          updatedAt: at,
        },
        { entity: "prayer_logs", id: "normal", data: { status: "completed" }, updatedAt: at },
        // The same size is fine for a single-record (blob) entity.
        {
          entity: "fasting",
          id: "fasting",
          data: { value: { note: "x".repeat(70 * 1024) } },
          updatedAt: at,
        },
      ],
    });

    expect(response).toMatchObject({ accepted: 3, conflicts: [] });
    const pulled = await syncService.pull(session.accessToken);
    expect(pulled.changes.map((change) => change.id).sort()).toEqual(["fasting", "normal"]);
  });
});
