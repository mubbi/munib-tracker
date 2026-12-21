import type { AdminBroadcast } from "@munib-tracker/db/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listAudienceUserIds } from "./broadcastAudience";
import { createRunBudget } from "./broadcastBudget";
import {
  claimBroadcastBatch,
  loadBroadcast,
  markBroadcastCompleted,
  markBroadcastFailed,
  recordBroadcastBatchProgress,
  releaseBroadcastBatchClaim,
} from "./broadcastCompletion";
import { bulkInsertInAppNotifications } from "./broadcastInAppWriter";
import { processBroadcastBatch, runBroadcastWithinBudget } from "./broadcastProcessor";
import { loadPushTargetsForUsers, prunePushTokens } from "./broadcastPushLoader";
import { sendBroadcastPush } from "./pushDelivery";
import {
  claimUserLocalDeliveries,
  listDueUndeliveredUserIds,
  listUndeliveredZoneGroups,
  markUserLocalProcessing,
  releaseUserLocalDeliveries,
} from "./userLocalAudience";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("./broadcastAudience", () => ({ listAudienceUserIds: vi.fn() }));
vi.mock("./broadcastInAppWriter", () => ({ bulkInsertInAppNotifications: vi.fn() }));
vi.mock("./broadcastPushLoader", () => ({
  loadPushTargetsForUsers: vi.fn(),
  prunePushTokens: vi.fn(),
  recordExpoTickets: vi.fn(),
}));
vi.mock("./pushDelivery", () => ({ sendBroadcastPush: vi.fn() }));
vi.mock("./userLocalAudience", () => ({
  listUndeliveredZoneGroups: vi.fn(),
  listDueUndeliveredUserIds: vi.fn(),
  claimUserLocalDeliveries: vi.fn(),
  releaseUserLocalDeliveries: vi.fn(),
  markUserLocalProcessing: vi.fn(),
}));
vi.mock("./broadcastCompletion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./broadcastCompletion")>();
  return {
    ...actual,
    loadBroadcast: vi.fn(),
    claimBroadcastBatch: vi.fn(),
    releaseBroadcastBatchClaim: vi.fn(),
    recordBroadcastBatchProgress: vi.fn(),
    markBroadcastCompleted: vi.fn(),
    markBroadcastFailed: vi.fn(),
  };
});

const USERS = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
  "00000000-0000-4000-8000-000000000003",
] as const;

const ACTIVE = new Set(["pending", "scheduled", "processing"]);
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** In-memory admin_broadcasts row; the mocks below give it real CAS semantics. */
let row: AdminBroadcast;
let pushedUserIds: string[];

function makeBroadcast(overrides: Partial<AdminBroadcast> = {}): AdminBroadcast {
  return {
    id: 7,
    status: "pending",
    category: "general",
    audience: "all_linked",
    title: "Hello",
    body: "World",
    subtitle: null,
    routeData: { broadcastId: 7 },
    filters: {},
    scheduleMode: "immediate",
    scheduledAt: null,
    scheduledWallClock: null,
    linkType: "none",
    externalUrl: null,
    sendInApp: false,
    sendPush: true,
    dedupeKeyPrefix: "admin-broadcast-test",
    cursorUserId: "",
    totalUsers: USERS.length,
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
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  row = makeBroadcast();
  pushedUserIds = [];

  vi.mocked(loadBroadcast).mockImplementation(async () => {
    await tick(); // let concurrent callers interleave on the read
    return { ...row };
  });
  vi.mocked(claimBroadcastBatch).mockImplementation(async (b, nextCursor) => {
    await tick();
    if (row.cursorUserId !== b.cursorUserId || !ACTIVE.has(row.status)) return null;
    row = { ...row, cursorUserId: nextCursor, status: "processing" };
    return { ...row };
  });
  vi.mocked(releaseBroadcastBatchClaim).mockImplementation(async (_id, claimed, previous) => {
    if (row.cursorUserId !== claimed) return false;
    row = { ...row, cursorUserId: previous };
    return true;
  });
  vi.mocked(recordBroadcastBatchProgress).mockImplementation(async (_id, counts) => {
    row = { ...row, usersProcessed: row.usersProcessed + counts.users };
    return { ...row };
  });
  vi.mocked(markBroadcastCompleted).mockImplementation(async (_id, _fallback, note) => {
    if (ACTIVE.has(row.status)) {
      row = { ...row, status: "completed", errorMessage: note ?? row.errorMessage };
    }
    return { ...row };
  });
  vi.mocked(markBroadcastFailed).mockImplementation(async (_id, message) => {
    if (ACTIVE.has(row.status)) row = { ...row, status: "failed", errorMessage: message };
  });
  vi.mocked(listAudienceUserIds).mockImplementation(async (_opts, after, limit) =>
    USERS.filter((id) => id > after).slice(0, limit),
  );
  vi.mocked(loadPushTargetsForUsers).mockImplementation(async (ids) =>
    ids.map((userId) => ({ userId, token: `ExponentPushToken[${userId}]`, platform: "expo" })),
  );
  vi.mocked(bulkInsertInAppNotifications).mockImplementation(async (ids) => ({
    idsByUserId: new Map(ids.map((id, i) => [id, i + 1])),
    insertedUserIds: [...ids],
  }));
  vi.mocked(prunePushTokens).mockResolvedValue(undefined);
  vi.mocked(sendBroadcastPush).mockImplementation(async (targets) => {
    pushedUserIds.push(...targets.map((t) => t.userId));
    return {
      expoSent: targets.length,
      webSent: 0,
      failed: 0,
      timedOut: 0,
      invalidTokens: [],
      expoTickets: [],
    };
  });
});

describe("processBroadcastBatch — atomic batch claim", () => {
  it("lets exactly one of two concurrent workers push a batch", async () => {
    const [a, b] = await Promise.all([processBroadcastBatch(7), processBroadcastBatch(7)]);

    expect(sendBroadcastPush).toHaveBeenCalledTimes(1);
    expect(pushedUserIds.sort()).toEqual([...USERS].sort());
    // The loser reports the contention and sent nothing.
    expect([a.contended, b.contended].filter(Boolean)).toHaveLength(1);
    expect(row.cursorUserId).toBe(USERS[USERS.length - 1]);
  });

  it("never re-pushes a push-only batch after its claim was lost (stale cursor)", async () => {
    const first = await processBroadcastBatch(7);
    expect(first.done).toBe(true);
    // A second worker that read the row before the first claimed it.
    vi.mocked(loadBroadcast).mockResolvedValueOnce(makeBroadcast({ status: "processing" }));
    const replay = await processBroadcastBatch(7);

    expect(replay.contended).toBe(true);
    expect(sendBroadcastPush).toHaveBeenCalledTimes(1);
    expect(pushedUserIds).toHaveLength(USERS.length);
  });

  it("does not replay a batch whose push phase failed (cursor already advanced)", async () => {
    vi.mocked(sendBroadcastPush).mockImplementationOnce(async (targets) => {
      pushedUserIds.push(...targets.map((t) => t.userId));
      throw new Error("function killed mid-push");
    });
    await expect(processBroadcastBatch(7)).rejects.toThrow(/function killed/);
    expect(row.status).toBe("failed");
    expect(releaseBroadcastBatchClaim).not.toHaveBeenCalled();

    // Operator resumes: the next run starts after the claimed batch.
    row = { ...row, status: "pending", errorMessage: null };
    const resumed = await processBroadcastBatch(7);
    expect(resumed.done).toBe(true);
    expect(sendBroadcastPush).toHaveBeenCalledTimes(1);
    expect(pushedUserIds).toHaveLength(USERS.length);
  });

  it("loads only the devices matching the broadcast's platform / language filters", async () => {
    const filters = { platforms: ["ios" as const], locales: ["ar"] };
    row = makeBroadcast({ filters });
    await processBroadcastBatch(7);
    expect(loadPushTargetsForUsers).toHaveBeenCalledWith(expect.any(Array), filters);
  });

  it("hands the batch back when it fails before anything was pushed", async () => {
    vi.mocked(loadPushTargetsForUsers).mockRejectedValueOnce(new Error("db hiccup"));
    await expect(processBroadcastBatch(7)).rejects.toThrow(/db hiccup/);
    expect(row.cursorUserId).toBe("");
    expect(row.status).toBe("failed");
    expect(sendBroadcastPush).not.toHaveBeenCalled();

    row = { ...row, status: "pending" };
    await processBroadcastBatch(7);
    expect(pushedUserIds.sort()).toEqual([...USERS].sort());
  });

  it("pushes only users whose inbox row this batch inserted", async () => {
    row = makeBroadcast({ sendInApp: true });
    const [first] = USERS;
    vi.mocked(bulkInsertInAppNotifications).mockResolvedValueOnce({
      idsByUserId: new Map([[first, 11]]),
      insertedUserIds: [first],
    });
    await processBroadcastBatch(7);
    expect(pushedUserIds).toEqual([first]);
  });

  it("stops claiming once the broadcast is cancelled and never marks it completed", async () => {
    row = makeBroadcast({ status: "cancelled" });
    const result = await processBroadcastBatch(7);
    expect(result).toMatchObject({ done: true });
    expect(claimBroadcastBatch).not.toHaveBeenCalled();
    expect(row.status).toBe("cancelled");

    // Cancel lands between the read and the claim: the claim fails, nothing is sent.
    row = makeBroadcast();
    vi.mocked(loadBroadcast).mockResolvedValueOnce(makeBroadcast());
    vi.mocked(claimBroadcastBatch).mockImplementationOnce(async () => {
      row = { ...row, status: "cancelled" };
      return null;
    });
    const raced = await processBroadcastBatch(7);
    expect(raced).toMatchObject({ done: true, contended: true });
    expect(sendBroadcastPush).not.toHaveBeenCalled();
    expect(row.status).toBe("cancelled");
  });
});

describe("processBroadcastBatch — each user's local time (user_local)", () => {
  // Users and the zone of their most recent token ("UTC" = no zone reported).
  const ZONES: Record<string, string> = {
    "00000000-0000-4000-8000-0000000000a1": "Asia/Karachi",
    "00000000-0000-4000-8000-0000000000a2": "Asia/Karachi",
    "00000000-0000-4000-8000-0000000000b1": "UTC",
    "00000000-0000-4000-8000-0000000000c1": "America/New_York",
    "00000000-0000-4000-8000-0000000000d1": "Mars/Unknown_Zone",
  };
  const ids = (prefix: string) =>
    Object.keys(ZONES).filter((id) => id.slice(-2).startsWith(prefix));
  let delivered: Set<string>;

  beforeEach(() => {
    delivered = new Set();
    row = makeBroadcast({
      scheduleMode: "user_local",
      status: "scheduled",
      scheduledWallClock: { year: 2026, month: 3, day: 10, hour: 8, minute: 0 },
      scheduledAt: new Date("2026-03-10T08:00:00Z"),
      totalUsers: Object.keys(ZONES).length,
    });
    vi.mocked(listUndeliveredZoneGroups).mockImplementation(async () => {
      const counts = new Map<string, number>();
      for (const [id, zone] of Object.entries(ZONES)) {
        if (!delivered.has(id)) counts.set(zone, (counts.get(zone) ?? 0) + 1);
      }
      return [...counts].map(([timeZone, users]) => ({ timeZone, users }));
    });
    vi.mocked(listDueUndeliveredUserIds).mockImplementation(async (_b, zones, limit) =>
      Object.entries(ZONES)
        .filter(([id, zone]) => zones.includes(zone) && !delivered.has(id))
        .map(([id]) => id)
        .sort()
        .slice(0, limit),
    );
    vi.mocked(claimUserLocalDeliveries).mockImplementation(async (_id, candidates) => {
      await tick();
      if (!ACTIVE.has(row.status)) return [];
      const fresh = candidates.filter((id) => !delivered.has(id));
      for (const id of fresh) delivered.add(id);
      return fresh;
    });
    vi.mocked(releaseUserLocalDeliveries).mockImplementation(async (_id, released) => {
      for (const id of released) delivered.delete(id);
    });
    vi.mocked(markUserLocalProcessing).mockImplementation(async () => {
      if (!ACTIVE.has(row.status)) return null;
      row = { ...row, status: "processing" };
      return { ...row };
    });
  });

  async function runAt(iso: string) {
    return processBroadcastBatch(7, { now: new Date(iso) });
  }

  it("delivers each zone when its clock reaches the time, each user exactly once", async () => {
    expect(await runAt("2026-03-09T17:00:00Z")).toMatchObject({ waiting: true }); // before UTC+14
    expect(pushedUserIds).toEqual([]);

    await runAt("2026-03-10T03:10:00Z"); // 08:10 in Karachi
    expect(pushedUserIds.sort()).toEqual(ids("a"));
    expect(row.status).toBe("processing");
    expect(await runAt("2026-03-10T03:20:00Z")).toMatchObject({ waiting: true }); // nothing new

    await runAt("2026-03-10T08:05:00Z"); // UTC users + the unknown zone (falls back to UTC)
    // New York is EDT (UTC−4) after 2026-03-08: due 12:00Z.
    expect(await runAt("2026-03-10T11:30:00Z")).toMatchObject({ waiting: true });
    await runAt("2026-03-10T12:10:00Z");

    expect(pushedUserIds.sort()).toEqual(Object.keys(ZONES).sort());
    expect(new Set(pushedUserIds).size).toBe(pushedUserIds.length);

    expect(await runAt("2026-03-10T12:20:00Z")).toMatchObject({ done: true });
    expect(row.status).toBe("completed");
  });

  it("lets only one of two concurrent workers deliver a due zone", async () => {
    await Promise.all([runAt("2026-03-10T03:10:00Z"), runAt("2026-03-10T03:10:00Z")]);
    expect(pushedUserIds.sort()).toEqual(ids("a"));
  });

  it("works for in-app-only broadcasts (inbox rows, no push)", async () => {
    row = { ...row, sendInApp: true, sendPush: false };
    await runAt("2026-03-10T03:10:00Z");
    await runAt("2026-03-10T03:15:00Z");
    expect(bulkInsertInAppNotifications).toHaveBeenCalledTimes(1);
    expect(vi.mocked(bulkInsertInAppNotifications).mock.calls[0]?.[0]).toEqual(ids("a"));
    expect(sendBroadcastPush).not.toHaveBeenCalled();
  });

  it("finishes instead of waiting forever when every remaining zone's window has closed", async () => {
    // First run long after everyone's time: all windows closed, nobody pushed late.
    const result = await runAt("2026-03-10T21:30:00Z");
    expect(result).toMatchObject({ done: true });
    expect(row.status).toBe("completed");
    expect(row.errorMessage).toMatch(/window closed/);
    expect(sendBroadcastPush).not.toHaveBeenCalled();
  });

  it("releases the claims when the batch fails before any push", async () => {
    vi.mocked(loadPushTargetsForUsers).mockRejectedValueOnce(new Error("db hiccup"));
    await expect(runAt("2026-03-10T03:10:00Z")).rejects.toThrow(/db hiccup/);
    expect(delivered.size).toBe(0);
    expect(row.status).toBe("failed");
  });

  it("claims nothing once the broadcast is cancelled", async () => {
    row = { ...row, status: "cancelled" };
    expect(await runAt("2026-03-10T03:10:00Z")).toMatchObject({ done: true });
    expect(claimUserLocalDeliveries).not.toHaveBeenCalled();
  });
});

describe("runBroadcastWithinBudget", () => {
  const userId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

  function endlessAudience(clock: { now: number }) {
    // Every listing "takes" 12 s and there is always a next user: only the budget stops the run.
    vi.mocked(listAudienceUserIds).mockImplementation(async (_o, after) => {
      clock.now += 12_000;
      const next = after ? Number(after.slice(-12)) + 1 : 1;
      return [userId(next)];
    });
  }

  it("runs a single batch inside the 60 s manual route budget", async () => {
    const clock = { now: 0 };
    endlessAudience(clock);
    const result = await runBroadcastWithinBudget(
      7,
      createRunBudget(60, () => clock.now),
    );
    expect(result).toMatchObject({ batches: 1, done: false });
  });

  it("keeps starting batches only while a worst-case batch fits the cron limit", async () => {
    const clock = { now: 0 };
    endlessAudience(clock);
    const budget = createRunBudget(300, () => clock.now);
    const result = await runBroadcastWithinBudget(7, budget);
    // 24 s per batch; the last batch may start at ≤ 260 s (300 − 35 worst case − 5 margin).
    expect(result.batches).toBe(11);
    expect(budget.canStartBatch()).toBe(false);
    expect(sendBroadcastPush).toHaveBeenCalledTimes(11);
  });
});
