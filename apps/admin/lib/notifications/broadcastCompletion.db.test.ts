import * as schema from "@munib-tracker/db/schema";
import { type AdminBroadcast, adminBroadcastsTable } from "@munib-tracker/db/schema";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  audienceOptionsForBroadcast,
  claimBroadcastBatch,
  loadBroadcast,
  markBroadcastCompleted,
  markBroadcastFailed,
  recordBroadcastBatchProgress,
  releaseBroadcastBatchClaim,
} from "./broadcastCompletion";

type Statement = { text: string; params: unknown[] };
type Answer = (statement: Statement) => unknown[][] | undefined;

const pg = vi.hoisted(() => ({
  db: null as unknown,
  statements: [] as { text: string; params: unknown[] }[],
  answer: (() => undefined) as (s: { text: string; params: unknown[] }) => unknown[][] | undefined,
}));

vi.mock("@/lib/db", () => ({ getDb: () => pg.db }));

/** node-postgres stand-in: records statements; `pg.answer` supplies array-mode rows. */
function installFakePg(answer: Answer) {
  pg.statements = [];
  pg.answer = answer;
  const client = {
    async query(config: string | { text: string }, params: unknown[] = []) {
      const statement = { text: typeof config === "string" ? config : config.text, params };
      pg.statements.push(statement);
      const rows = pg.answer(statement) ?? [];
      return { rows, rowCount: rows.length };
    },
  };
  pg.db = drizzle({ client: client as never, schema });
}

const COLUMNS = Object.entries(getTableColumns(adminBroadcastsTable));

/** An `admin_broadcasts` row in `returning *` / `select *` column order (driver values). */
function broadcastRow(overrides: Partial<Record<keyof AdminBroadcast, unknown>> = {}): unknown[] {
  const base: Partial<Record<keyof AdminBroadcast, unknown>> = {
    id: 7,
    status: "processing",
    category: "announcement",
    audience: "all",
    title: "Eid Mubarak",
    body: "From the team",
    subtitle: null,
    routeData: null,
    filters: {},
    scheduleMode: "immediate",
    scheduledAt: null,
    scheduledWallClock: null,
    linkType: "none",
    externalUrl: null,
    sendInApp: true,
    sendPush: true,
    dedupeKeyPrefix: "admin-broadcast-7",
    cursorUserId: "",
    totalUsers: 10,
    usersProcessed: 0,
    inAppSent: 0,
    pushExpoSent: 0,
    pushWebSent: 0,
    pushFailed: 0,
    openedCount: 0,
    clickedCount: 0,
    errorMessage: null,
    createdByAdminId: 1,
    createdByEmail: "ops@example.com",
    startedAt: null,
    completedAt: null,
    createdAt: "2026-03-10 08:00:00",
    ...overrides,
  };
  return COLUMNS.map(([key]) => base[key as keyof AdminBroadcast] ?? null);
}

const fallback = { id: 7, status: "cancelled" } as AdminBroadcast;
const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000200";

beforeEach(() => {
  installFakePg(() => undefined);
});

describe("claimBroadcastBatch", () => {
  it("returns the claimed row when this worker's compare-and-set wins", async () => {
    installFakePg(({ text }) =>
      text.startsWith('update "admin_broadcasts"') ? [broadcastRow({ cursorUserId: B })] : [],
    );
    const claimed = await claimBroadcastBatch(
      { id: 7, cursorUserId: A },
      B,
      new Date("2026-03-10T08:00:00Z"),
    );
    expect(claimed).toMatchObject({ id: 7, cursorUserId: B, status: "processing" });
    expect(pg.statements).toHaveLength(1);
    expect(pg.statements[0]?.params).toEqual(expect.arrayContaining([7, A, B]));
  });

  it("returns null when another worker already moved the cursor (no row updated)", async () => {
    await expect(claimBroadcastBatch({ id: 7, cursorUserId: A }, B, new Date())).resolves.toBe(
      null,
    );
  });
});

describe("releaseBroadcastBatchClaim", () => {
  it("rewinds only while the cursor is still the one this worker claimed", async () => {
    installFakePg(() => [[7]]);
    await expect(releaseBroadcastBatchClaim(7, B, A)).resolves.toBe(true);
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toMatch(
      /^update "admin_broadcasts" set "cursor_user_id" = \$1 where \("admin_broadcasts"\."id" = \$2 and "admin_broadcasts"\."cursor_user_id" = \$3\) returning "id"$/,
    );
    expect(params).toEqual([A, 7, B]);
  });

  it("reports false when another worker has moved past the claim", async () => {
    await expect(releaseBroadcastBatchClaim(7, B, A)).resolves.toBe(false);
  });
});

describe("recordBroadcastBatchProgress", () => {
  it("adds the batch counters in SQL without touching status", async () => {
    installFakePg(() => [broadcastRow({ usersProcessed: 5, pushFailed: 1 })]);
    const updated = await recordBroadcastBatchProgress(7, {
      users: 5,
      inAppSent: 5,
      pushExpoSent: 3,
      pushWebSent: 1,
      pushFailed: 1,
    });
    expect(updated).toMatchObject({ usersProcessed: 5, pushFailed: 1 });
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toContain('"users_processed" = "admin_broadcasts"."users_processed" + $');
    expect(text).toContain('"push_failed" = "admin_broadcasts"."push_failed" + $');
    expect(text.split(" where ")[0]).not.toContain('"status"');
    expect(params).toEqual([5, 5, 3, 1, 1, 7]);
  });

  it("returns undefined when the broadcast row is gone", async () => {
    await expect(
      recordBroadcastBatchProgress(7, {
        users: 1,
        inAppSent: 0,
        pushExpoSent: 0,
        pushWebSent: 0,
        pushFailed: 0,
      }),
    ).resolves.toBeUndefined();
  });
});

describe("markBroadcastCompleted", () => {
  it("completes an active broadcast and records a note as the error message", async () => {
    installFakePg(({ text }) =>
      text.startsWith("update")
        ? [broadcastRow({ status: "completed", errorMessage: "window closed" })]
        : [],
    );
    const result = await markBroadcastCompleted(7, fallback, "window closed");
    expect(result).toMatchObject({ status: "completed", errorMessage: "window closed" });
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toMatch(/set "status" = \$1, "error_message" = \$2, "completed_at" = \$3/);
    expect(text).toMatch(/"admin_broadcasts"\."status" in \(\$\d+, \$\d+, \$\d+\)/);
    expect(params).toEqual(
      expect.arrayContaining(["completed", "window closed", "pending", "scheduled", "processing"]),
    );
    expect(pg.statements).toHaveLength(1);
  });

  it("leaves error_message alone without a note", async () => {
    installFakePg(() => [broadcastRow({ status: "completed" })]);
    await markBroadcastCompleted(7, fallback);
    expect(pg.statements[0]?.text.split(" where ")[0]).toBe(
      'update "admin_broadcasts" set "status" = $1, "completed_at" = $2',
    );
  });

  it("returns the current row when the broadcast was no longer active (a Cancel stays a Cancel)", async () => {
    installFakePg(({ text }) =>
      text.startsWith("select") ? [broadcastRow({ status: "cancelled" })] : [],
    );
    await expect(markBroadcastCompleted(7, fallback)).resolves.toMatchObject({
      id: 7,
      status: "cancelled",
    });
    expect(pg.statements.map((s) => s.text.split(" ")[0])).toEqual(["update", "select"]);
  });

  it("falls back to the caller's copy when the row has disappeared", async () => {
    await expect(markBroadcastCompleted(7, fallback)).resolves.toBe(fallback);
  });
});

describe("markBroadcastFailed", () => {
  it("caps the stored message at 500 chars and only fails an active broadcast", async () => {
    await markBroadcastFailed(7, "x".repeat(800));
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toMatch(/^update "admin_broadcasts" set "status" = \$1, "error_message" = \$2/);
    expect(text).toMatch(/"admin_broadcasts"\."status" in \(/);
    expect(params[0]).toBe("failed");
    expect(params[1]).toBe("x".repeat(500));
  });
});

describe("loadBroadcast", () => {
  it("returns the row or null", async () => {
    installFakePg(() => [broadcastRow({ title: "Ramadan" })]);
    await expect(loadBroadcast(7)).resolves.toMatchObject({ id: 7, title: "Ramadan" });
    installFakePg(() => []);
    await expect(loadBroadcast(8)).resolves.toBeNull();
  });
});

describe("audienceOptionsForBroadcast", () => {
  it("passes audience, filters (empty when null) and the dedupe prefix", () => {
    expect(
      audienceOptionsForBroadcast({
        audience: "all",
        filters: null,
        dedupeKeyPrefix: "admin-broadcast-7",
      } as unknown as AdminBroadcast),
    ).toEqual({ audience: "all", filters: {}, dedupeKeyPrefix: "admin-broadcast-7" });
    expect(
      audienceOptionsForBroadcast({
        audience: "all",
        filters: { platforms: ["ios"] },
        dedupeKeyPrefix: "p",
      } as unknown as AdminBroadcast).filters,
    ).toEqual({ platforms: ["ios"] });
  });
});
