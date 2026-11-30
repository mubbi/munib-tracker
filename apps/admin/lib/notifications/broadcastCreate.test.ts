import { adminBroadcastsTable, type InsertAdminBroadcast } from "@munib-tracker/db/schema";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type AuditInput, writeAuditLog } from "@/lib/audit";
import type { AdminDb } from "@/lib/db";
import {
  type BroadcastCreateStore,
  type BroadcastCreateTransaction,
  type BroadcastDraft,
  broadcastDedupePrefix,
  createBroadcastOnce,
  drizzleBroadcastCreateTransaction,
} from "./broadcastCreate";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/audit", () => ({ writeAuditLog: vi.fn(async () => 1) }));

type Row = InsertAdminBroadcast & { id: number };

/**
 * In-memory admin_broadcasts with Postgres-like semantics for this flow:
 * transactions run one at a time while `lockRequest` holds the advisory lock,
 * and a transaction that throws leaves no rows or audit entries behind.
 */
function fakeDatabase() {
  const rows: Row[] = [];
  const audits: AuditInput[] = [];
  let nextId = 100;
  let lockTail: Promise<void> = Promise.resolve();

  const transaction: BroadcastCreateTransaction = async (work) => {
    let release: () => void = () => {};
    const pendingRows: Row[] = [];
    const pendingAudits: AuditInput[] = [];
    const store: BroadcastCreateStore = {
      async lockRequest() {
        const previous = lockTail;
        lockTail = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
      },
      async findByDedupePrefix(prefix) {
        await new Promise((r) => setTimeout(r, 0));
        const row = rows.find((r) => r.dedupeKeyPrefix === prefix);
        return row
          ? {
              id: row.id,
              totalUsers: row.totalUsers ?? null,
              scheduleMode: row.scheduleMode ?? "immediate",
              createdByAdminId: row.createdByAdminId ?? null,
            }
          : null;
      },
      async nextBroadcastId() {
        nextId += 1;
        return nextId;
      },
      async insert(values) {
        pendingRows.push(values);
      },
      async writeAudit(entry) {
        pendingAudits.push(entry);
      },
    };
    try {
      const result = await work(store);
      rows.push(...pendingRows);
      audits.push(...pendingAudits);
      return result;
    } finally {
      release();
    }
  };
  return { rows, audits, transaction };
}

const REQUEST_ID = "6f1c2a44-9b1e-4f5e-8a3d-2c7b9e0d1f22";

function draft(overrides: Partial<BroadcastDraft> = {}): BroadcastDraft {
  const prefix = broadcastDedupePrefix(REQUEST_ID);
  return {
    adminUserId: 1,
    dedupeKeyPrefix: prefix,
    totalUsers: 42,
    scheduled: false,
    values: (id) => ({
      id,
      status: "pending",
      category: "general",
      audience: "all_linked",
      title: "Hi",
      body: "There",
      routeData: { broadcastId: id },
      dedupeKeyPrefix: prefix,
      totalUsers: 42,
      createdByAdminId: 1,
      createdByEmail: "ops@example.com",
    }),
    audit: (id) => ({
      adminUserId: 1,
      adminEmail: "ops@example.com",
      adminRole: "ops",
      action: "create_admin_broadcast",
      targetType: "admin_broadcast",
      targetId: String(id),
    }),
    ...overrides,
  };
}

describe("createBroadcastOnce", () => {
  it("creates one broadcast for two concurrent submits of the same wizard session", async () => {
    const dbFake = fakeDatabase();
    const [a, b] = await Promise.all([
      createBroadcastOnce(dbFake.transaction, draft()),
      createBroadcastOnce(dbFake.transaction, draft()),
    ]);

    expect(dbFake.rows).toHaveLength(1);
    expect(dbFake.audits).toHaveLength(1);
    expect(a.broadcastId).toBe(b.broadcastId);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
  });

  it("returns the existing broadcast when Confirm is submitted again later", async () => {
    const dbFake = fakeDatabase();
    const first = await createBroadcastOnce(dbFake.transaction, draft());
    const again = await createBroadcastOnce(dbFake.transaction, draft({ totalUsers: 999 }));
    expect(again).toEqual({ ...first, replayed: true });
    expect(dbFake.rows).toHaveLength(1);
  });

  it("inserts final route data and dedupe prefix in the same statement as the row", async () => {
    const dbFake = fakeDatabase();
    const created = await createBroadcastOnce(dbFake.transaction, draft());
    expect(dbFake.rows[0]).toMatchObject({
      id: created.broadcastId,
      routeData: { broadcastId: created.broadcastId },
      dedupeKeyPrefix: `admin-broadcast-${REQUEST_ID}`,
    });
  });

  it("refuses a request id that another admin already used", async () => {
    const dbFake = fakeDatabase();
    await createBroadcastOnce(dbFake.transaction, draft());
    await expect(
      createBroadcastOnce(dbFake.transaction, draft({ adminUserId: 2 })),
    ).rejects.toThrow(/already used/);
    expect(dbFake.rows).toHaveLength(1);
  });

  it("rolls the insert back when the audit write fails", async () => {
    const dbFake = fakeDatabase();
    await expect(
      createBroadcastOnce(
        dbFake.transaction,
        draft({
          audit: () => {
            throw new Error("audit insert failed");
          },
        }),
      ),
    ).rejects.toThrow(/audit insert failed/);
    expect(dbFake.rows).toHaveLength(0);
  });
});

describe("broadcastDedupePrefix", () => {
  it("is stable per request id and fits the 64-byte APNs collapse-id limit", () => {
    const prefix = broadcastDedupePrefix(REQUEST_ID.toUpperCase());
    expect(prefix).toBe(`admin-broadcast-${REQUEST_ID}`);
    expect(Buffer.byteLength(prefix)).toBeLessThanOrEqual(64);
  });
});

const dialect = new PgDialect();

/**
 * Minimal Drizzle stand-in: `db.transaction` hands the callback one `tx` whose
 * builder chains record their arguments. `execute` answers the id reservation
 * with `nextvalRows`; the dedupe lookup resolves to `existingRows`.
 */
function fakeDrizzle({
  existingRows = [] as unknown[],
  nextvalRows = [{ id: 7 }] as unknown[],
} = {}) {
  const executed: { sql: string; params: unknown[] }[] = [];
  const execute = vi.fn(async (query: SQL) => {
    const { sql, params } = dialect.sqlToQuery(query);
    executed.push({ sql, params });
    return { rows: sql.includes("nextval") ? nextvalRows : [] };
  });
  const limit = vi.fn(async (_n: number) => existingRows);
  const where = vi.fn((_condition: SQL) => ({ limit }));
  const from = vi.fn((_table: unknown) => ({ where }));
  const select = vi.fn((_fields: Record<string, unknown>) => ({ from }));
  const values = vi.fn(async (_values: unknown) => undefined);
  const insert = vi.fn((_table: unknown) => ({ values }));
  const tx = { execute, select, insert };
  const transaction = vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));
  const db = { transaction } as unknown as AdminDb;
  return { db, tx, transaction, executed, select, from, where, limit, insert, values };
}

describe("drizzleBroadcastCreateTransaction", () => {
  beforeEach(() => {
    vi.mocked(writeAuditLog).mockClear();
  });

  it("locks, looks up, reserves an id, inserts and audits inside one transaction", async () => {
    const fake = fakeDrizzle();
    const d = draft();
    const result = await createBroadcastOnce(drizzleBroadcastCreateTransaction(fake.db), d);

    expect(result).toEqual({ broadcastId: 7, totalUsers: 42, scheduled: false, replayed: false });
    expect(fake.transaction).toHaveBeenCalledTimes(1);

    expect(fake.executed).toHaveLength(2);
    expect(fake.executed[0]).toEqual({
      sql: "select pg_advisory_xact_lock(hashtext($1))",
      params: [d.dedupeKeyPrefix],
    });
    expect(fake.executed[1]?.sql).toBe(
      "select nextval(pg_get_serial_sequence('admin_broadcasts', 'id'))::int as id",
    );

    expect(Object.keys(fake.select.mock.calls[0]?.[0] ?? {})).toEqual([
      "id",
      "totalUsers",
      "scheduleMode",
      "createdByAdminId",
    ]);
    expect(fake.from).toHaveBeenCalledWith(adminBroadcastsTable);
    const condition = fake.where.mock.calls[0]?.[0] as SQL;
    expect(dialect.sqlToQuery(condition)).toMatchObject({
      sql: '"admin_broadcasts"."dedupe_key_prefix" = $1',
      params: [d.dedupeKeyPrefix],
    });
    expect(fake.limit).toHaveBeenCalledWith(1);

    expect(fake.insert).toHaveBeenCalledWith(adminBroadcastsTable);
    expect(fake.values).toHaveBeenCalledWith(d.values(7));
    expect(writeAuditLog).toHaveBeenCalledWith(d.audit(7), fake.tx);
  });

  it("replays the stored row, falling back to the draft's audience size when unset", async () => {
    const fake = fakeDrizzle({
      existingRows: [{ id: 55, totalUsers: null, scheduleMode: "fixed_utc", createdByAdminId: 1 }],
    });
    const result = await createBroadcastOnce(drizzleBroadcastCreateTransaction(fake.db), draft());

    expect(result).toEqual({ broadcastId: 55, totalUsers: 42, scheduled: true, replayed: true });
    expect(fake.executed).toHaveLength(1);
    expect(fake.insert).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it.each([
    ["no row", []],
    ["a zero id", [{ id: 0 }]],
    ["a negative id", [{ id: -3 }]],
    ["an unsafe integer", [{ id: 2 ** 53 }]],
    ["a non-numeric id", [{ id: "abc" }]],
  ])("refuses to insert when the sequence returns %s", async (_label, nextvalRows) => {
    const fake = fakeDrizzle({ nextvalRows });
    await expect(
      createBroadcastOnce(drizzleBroadcastCreateTransaction(fake.db), draft()),
    ).rejects.toThrow("Could not reserve a broadcast id");
    expect(fake.insert).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("accepts a sequence id returned as a numeric string", async () => {
    const fake = fakeDrizzle({ nextvalRows: [{ id: "12" }] });
    const result = await createBroadcastOnce(drizzleBroadcastCreateTransaction(fake.db), draft());
    expect(result.broadcastId).toBe(12);
    expect(fake.values).toHaveBeenCalledWith(expect.objectContaining({ id: 12 }));
  });
});
