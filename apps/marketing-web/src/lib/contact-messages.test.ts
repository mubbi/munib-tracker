import { describe, expect, it, vi } from "vitest";

const calls: string[] = [];
/** Per count query: a number, or `null` for a query that returns no row. */
let counts: (number | null)[] = [];
const inserted: Record<string, unknown>[] = [];
let transactionCalls = 0;

function makeTx() {
  return {
    execute: vi.fn(async (query: { queryChunks?: unknown[] }) => {
      const text = JSON.stringify(query.queryChunks ?? []);
      calls.push(text.includes("contact:email:") ? "lock:email" : "lock:ip");
    }),
    select: vi.fn(() => ({
      from: () => ({
        where: async () => {
          calls.push("count");
          const next = counts.shift();
          return next === null ? [] : [{ count: next ?? 0 }];
        },
      }),
    })),
    insert: vi.fn(() => ({
      values: async (row: Record<string, unknown>) => {
        inserted.push(row);
        calls.push("insert");
      },
    })),
  };
}

vi.mock("./db", () => ({
  getDb: () => ({
    transaction: async (fn: (tx: ReturnType<typeof makeTx>) => Promise<unknown>) => {
      transactionCalls += 1;
      return fn(makeTx());
    },
  }),
}));

import {
  CONTACT_RATE_LIMIT,
  CONTACT_UNKNOWN_IP_RATE_LIMIT,
  insertContactMessageWithinLimits,
} from "./contact-messages";

const input = {
  name: "Aisha",
  email: "a@example.com",
  message: "hi",
  ipAddress: "203.0.113.1",
  ipLimit: 5,
};

describe("insertContactMessageWithinLimits", () => {
  it("locks, counts and inserts inside one transaction (race-free)", async () => {
    calls.length = 0;
    transactionCalls = 0;
    counts = [0, 0];
    const result = await insertContactMessageWithinLimits(input);
    expect(result.status).toBe("inserted");
    expect(transactionCalls).toBe(1);
    expect(calls).toEqual(["lock:email", "lock:ip", "count", "count", "insert"]);
  });

  it("rejects on the email limit without inserting", async () => {
    calls.length = 0;
    counts = [2];
    await expect(insertContactMessageWithinLimits(input)).resolves.toEqual({
      status: "rate_limited_email",
    });
    expect(calls).not.toContain("insert");
  });

  it("rejects on the per-call IP limit without inserting", async () => {
    calls.length = 0;
    counts = [0, 5];
    await expect(insertContactMessageWithinLimits(input)).resolves.toEqual({
      status: "rate_limited_ip",
    });
    expect(calls).not.toContain("insert");
  });

  it("honours a different IP limit (unknown-IP bucket)", async () => {
    calls.length = 0;
    counts = [0, 19];
    const result = await insertContactMessageWithinLimits({
      ...input,
      ipAddress: "unknown",
      ipLimit: 20,
    });
    expect(result.status).toBe("inserted");
  });

  // Defence in depth: no caller can skip the per-IP check by passing no
  // address — a missing / null / blank IP is the shared unknown-IP bucket.
  it("locks and counts the unknown-IP bucket when no client address is given", async () => {
    calls.length = 0;
    inserted.length = 0;
    counts = [1, 0];
    const result = await insertContactMessageWithinLimits({
      name: "Aisha",
      email: "a@example.com",
      message: "hi",
      ipLimit: 5,
    });
    expect(result.status).toBe("inserted");
    expect(calls).toEqual(["lock:email", "lock:ip", "count", "count", "insert"]);
    expect(inserted[0]).toMatchObject({ ipAddress: "unknown", userAgent: null, status: "new" });
  });

  it.each([[null], [""], ["   "]])(
    "treats IP %j like a missing one (unknown bucket, still limited)",
    async (ipAddress) => {
      calls.length = 0;
      inserted.length = 0;
      counts = [0, 0];
      const result = await insertContactMessageWithinLimits({ ...input, ipAddress });
      expect(result.status).toBe("inserted");
      expect(calls).toEqual(["lock:email", "lock:ip", "count", "count", "insert"]);
      expect(inserted[0]).toMatchObject({ ipAddress: "unknown" });
    },
  );

  it("rate-limits a blank IP once the unknown bucket is at its limit", async () => {
    calls.length = 0;
    counts = [0, 5];
    await expect(
      insertContactMessageWithinLimits({ ...input, ipAddress: "", ipLimit: 5 }),
    ).resolves.toEqual({ status: "rate_limited_ip" });
    expect(calls).not.toContain("insert");
  });

  it("never lets a blank IP use a looser limit than the unknown-IP bucket", async () => {
    calls.length = 0;
    counts = [0, CONTACT_UNKNOWN_IP_RATE_LIMIT];
    await expect(
      insertContactMessageWithinLimits({ ...input, ipAddress: null, ipLimit: 1_000 }),
    ).resolves.toEqual({ status: "rate_limited_ip" });
  });

  it("treats count queries that return no row as zero", async () => {
    calls.length = 0;
    inserted.length = 0;
    counts = [null, null];
    const result = await insertContactMessageWithinLimits({ ...input, userAgent: "vitest" });
    expect(result).toEqual({ status: "inserted", id: expect.any(String) });
    expect(calls).toEqual(["lock:email", "lock:ip", "count", "count", "insert"]);
  });

  it("stores the submitted fields with a fresh id and matching timestamps", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));
    try {
      inserted.length = 0;
      counts = [1, 4];
      const result = await insertContactMessageWithinLimits({ ...input, userAgent: "vitest" });
      const row = inserted[0];
      expect(row).toMatchObject({
        name: "Aisha",
        email: "a@example.com",
        message: "hi",
        status: "new",
        ipAddress: "203.0.113.1",
        userAgent: "vitest",
        createdAt: new Date("2026-11-30T12:00:00.000Z"),
        updatedAt: new Date("2026-11-30T12:00:00.000Z"),
      });
      expect(result).toEqual({ status: "inserted", id: row?.id });
      expect(row?.id).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows submissions just under each limit and rejects exactly at it", async () => {
    counts = [CONTACT_RATE_LIMIT - 1, 4];
    await expect(insertContactMessageWithinLimits(input)).resolves.toMatchObject({
      status: "inserted",
    });
    counts = [CONTACT_RATE_LIMIT];
    await expect(insertContactMessageWithinLimits(input)).resolves.toEqual({
      status: "rate_limited_email",
    });
  });
});
