import * as schema from "@munib-tracker/db/schema";
import { drizzle } from "drizzle-orm/node-postgres";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import { createRunBudget } from "./broadcastBudget";
import { buildDueBroadcastsQuery, processDueBroadcasts } from "./broadcastCron";
import { runBroadcastWithinBudget } from "./broadcastProcessor";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("./broadcastProcessor", () => ({
  runBroadcastWithinBudget: vi.fn(),
  describeBroadcastError: (err: unknown) => (err instanceof Error ? err.message : "error"),
}));

const mockDb = drizzle.mock({ schema });

function stubDueRows(ids: number[]) {
  // `buildDueBroadcastsQuery(getDb(), …)` is awaited directly; return a thenable chain.
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => Promise.resolve(ids.map((id) => ({ id }))),
  };
  vi.mocked(getDb).mockReturnValue(chain as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildDueBroadcastsQuery", () => {
  it("orders oldest schedule first (immediate first) so stuck rows can't starve new ones", () => {
    const { sql } = buildDueBroadcastsQuery(mockDb, new Date("2026-03-10T08:00:00Z"), 5).toSQL();
    expect(sql).toMatch(
      /order by "admin_broadcasts"\."scheduled_at" asc nulls first, "admin_broadcasts"\."id" asc/,
    );
    expect(sql).toMatch(/limit \$\d+$/);
  });

  it("picks user_local rows from the moment the first zone can be due", () => {
    const now = new Date("2026-03-10T08:00:00Z");
    const { sql, params } = buildDueBroadcastsQuery(mockDb, now, 5).toSQL();
    expect(sql).toContain("'user_local'");
    expect(sql).toMatch(/"scheduled_at" <= \$\d+/);
    // A user_local row opens when UTC+14 reaches its wall clock: scheduled_at ≤ now + 14 h.
    expect(params).toContainEqual(new Date("2026-03-10T22:00:00.000Z"));
  });
});

describe("processDueBroadcasts", () => {
  it("keeps processing the other broadcasts when one fails, then reports the failure", async () => {
    stubDueRows([1, 2, 3]);
    vi.mocked(runBroadcastWithinBudget).mockImplementation(async (id) => {
      if (id === 2) throw new Error("boom");
      return { done: true, batches: 1, broadcast: { id } as never };
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(processDueBroadcasts({ budget: createRunBudget(300) })).rejects.toThrow(/ids: 2/);
    expect(runBroadcastWithinBudget).toHaveBeenCalledTimes(3);
    consoleError.mockRestore();
  });

  it("stops picking up broadcasts once the run budget is spent", async () => {
    stubDueRows([1, 2]);
    let clock = 0;
    vi.mocked(runBroadcastWithinBudget).mockImplementation(async (id) => {
      clock += 290_000;
      return { done: false, batches: 9, broadcast: { id } as never };
    });
    const processed = await processDueBroadcasts({ budget: createRunBudget(300, () => clock) });
    expect(processed).toEqual([1]);
  });
});
