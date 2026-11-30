import * as schema from "@munib-tracker/db/schema";
import { type AdminBroadcast, adminBroadcastsTable } from "@munib-tracker/db/schema";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimUserLocalDeliveries,
  listDueUndeliveredUserIds,
  listUndeliveredZoneGroups,
  markUserLocalProcessing,
  releaseUserLocalDeliveries,
} from "./userLocalAudience";

const pg = vi.hoisted(() => ({
  db: null as unknown,
  statements: [] as { text: string; params: unknown[]; arrayMode: boolean }[],
  answer: (() => undefined) as (s: { text: string; params: unknown[] }) => unknown[] | undefined,
}));

vi.mock("@/lib/db", () => ({ getDb: () => pg.db }));

/** node-postgres stand-in: records statements; `answer` supplies the result rows. */
function installFakePg(answer: (s: { text: string; params: unknown[] }) => unknown[] | undefined) {
  pg.statements = [];
  pg.answer = answer;
  const client = {
    async query(config: string | { text: string; rowMode?: string }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      const arrayMode = typeof config === "object" && config.rowMode === "array";
      pg.statements.push({ text, params, arrayMode });
      const rows = pg.answer({ text, params }) ?? [];
      return { rows, rowCount: rows.length };
    },
  };
  pg.db = drizzle({ client: client as never, schema });
}

const U1 = "00000000-0000-4000-8000-000000000001";
const U2 = "00000000-0000-4000-8000-000000000002";

function broadcast(overrides: Partial<AdminBroadcast> = {}): AdminBroadcast {
  return {
    id: 9,
    status: "scheduled",
    audience: "all",
    filters: {},
    sendInApp: true,
    dedupeKeyPrefix: "admin-broadcast-9",
    ...overrides,
  } as AdminBroadcast;
}

const COLUMNS = Object.keys(getTableColumns(adminBroadcastsTable));
function broadcastRow(values: Record<string, unknown>): unknown[] {
  const base: Record<string, unknown> = {
    id: 9,
    status: "processing",
    category: "announcement",
    audience: "all",
    title: "t",
    body: "b",
    filters: {},
    scheduleMode: "user_local",
    linkType: "none",
    sendInApp: true,
    sendPush: true,
    dedupeKeyPrefix: "admin-broadcast-9",
    cursorUserId: "",
    usersProcessed: 0,
    inAppSent: 0,
    pushExpoSent: 0,
    pushWebSent: 0,
    pushFailed: 0,
    openedCount: 0,
    clickedCount: 0,
    createdByEmail: "ops@example.com",
    createdAt: "2026-03-10 08:00:00",
    ...values,
  };
  return COLUMNS.map((key) => base[key] ?? null);
}

beforeEach(() => {
  installFakePg(() => undefined);
});

describe("listUndeliveredZoneGroups", () => {
  it("groups undelivered users by zone and turns the count into a number", async () => {
    installFakePg(() => [
      ["Asia/Karachi", "12"],
      ["UTC", 3],
    ]);
    await expect(listUndeliveredZoneGroups(broadcast())).resolves.toEqual([
      { timeZone: "Asia/Karachi", users: 12 },
      { timeZone: "UTC", users: 3 },
    ]);
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toMatch(/from "users" where/);
    expect(text).toMatch(/group by coalesce\(\(/);
    // Skips users already claimed for this broadcast, and (in-app) users with its inbox row.
    expect(text).toContain('select 1 from "admin_broadcast_deliveries" d');
    expect(text).toContain("select 1 from in_app_notifications ian");
    expect(params).toEqual(expect.arrayContaining([9, "admin-broadcast-9-%"]));
  });

  it("treats missing filters as no filters", async () => {
    installFakePg(() => []);
    await expect(
      listUndeliveredZoneGroups(
        broadcast({ filters: null as unknown as AdminBroadcast["filters"] }),
      ),
    ).resolves.toEqual([]);
    expect(pg.statements[0]?.text).toMatch(/from "users" where/);
  });

  it("push-only broadcasts do not filter on the inbox dedupe key", async () => {
    installFakePg(() => []);
    await expect(listUndeliveredZoneGroups(broadcast({ sendInApp: false }))).resolves.toEqual([]);
    expect(pg.statements[0]?.text).not.toContain("in_app_notifications");
  });
});

describe("listDueUndeliveredUserIds", () => {
  it("queries nothing when no zone is due", async () => {
    await expect(listDueUndeliveredUserIds(broadcast(), [], 50)).resolves.toEqual([]);
    expect(pg.statements).toHaveLength(0);
  });

  it("selects the next batch in id order, limited, for the due zones only", async () => {
    installFakePg(() => [[U1], [U2]]);
    await expect(
      listDueUndeliveredUserIds(broadcast(), ["Asia/Karachi", "Asia/Dubai"], 50),
    ).resolves.toEqual([U1, U2]);
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toMatch(/^select "id" from "users"/);
    expect(text).toMatch(/order by "users"\."id" asc limit \$\d+$/);
    expect(params).toEqual(expect.arrayContaining(["Asia/Karachi", "Asia/Dubai", 50]));
  });
});

describe("claimUserLocalDeliveries", () => {
  it("claims nothing (and runs no query) for an empty batch", async () => {
    await expect(claimUserLocalDeliveries(9, [])).resolves.toEqual([]);
    expect(pg.statements).toHaveLength(0);
  });

  it("returns only the users this call inserted", async () => {
    // Another worker already claimed U2: ON CONFLICT DO NOTHING returns just U1.
    installFakePg(() => [{ user_id: U1 }]);
    await expect(claimUserLocalDeliveries(9, [U1, U2])).resolves.toEqual([U1]);
    const statement = pg.statements[0];
    expect(statement?.arrayMode).toBe(false);
    expect(statement?.text).toMatch(/on conflict do nothing\s+returning "user_id"/);
    expect(statement?.params).toEqual(expect.arrayContaining([9, U1, U2]));
  });
});

describe("releaseUserLocalDeliveries", () => {
  it("does nothing for an empty batch", async () => {
    await releaseUserLocalDeliveries(9, []);
    expect(pg.statements).toHaveLength(0);
  });

  it("deletes exactly this broadcast's rows for the given users", async () => {
    await releaseUserLocalDeliveries(9, [U1, U2]);
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toBe(
      'delete from "admin_broadcast_deliveries" where ("admin_broadcast_deliveries"."broadcast_id" = $1 and "admin_broadcast_deliveries"."user_id" in ($2, $3))',
    );
    expect(params).toEqual([9, U1, U2]);
  });
});

describe("markUserLocalProcessing", () => {
  it("returns an already-processing broadcast without writing", async () => {
    const b = broadcast({ status: "processing" });
    await expect(markUserLocalProcessing(b, new Date())).resolves.toBe(b);
    expect(pg.statements).toHaveLength(0);
  });

  it("moves an active broadcast to processing, keeping an existing startedAt", async () => {
    installFakePg(() => [broadcastRow({ status: "processing" })]);
    const now = new Date("2026-03-10T08:00:00Z");
    await expect(markUserLocalProcessing(broadcast(), now)).resolves.toMatchObject({
      id: 9,
      status: "processing",
    });
    const { text, params } = pg.statements[0] ?? { text: "", params: [] };
    expect(text).toMatch(
      /^update "admin_broadcasts" set "status" = \$1, "started_at" = coalesce\("admin_broadcasts"\."started_at", \$2\)/,
    );
    expect(text).toMatch(/"admin_broadcasts"\."status" in \(\$\d+, \$\d+, \$\d+\)/);
    expect(params).toEqual(expect.arrayContaining(["processing", 9, "pending", "scheduled"]));
  });

  it("returns null when the broadcast was cancelled meanwhile (no row updated)", async () => {
    await expect(markUserLocalProcessing(broadcast(), new Date())).resolves.toBeNull();
  });
});
