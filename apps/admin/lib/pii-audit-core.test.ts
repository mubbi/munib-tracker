import { describe, expect, it, vi } from "vitest";
import type { AuditInput } from "./audit";
import {
  buildPiiAuditEntry,
  describePiiAuditTarget,
  identitySearchEvent,
  identityViewEvent,
  isPrefetchRequest,
  PII_AUDIT_DEDUPE_MS,
  type PiiAuditDeps,
  recordPersonalDataAccess,
  searchQueryHash,
} from "./pii-audit-core";

const SECRET = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const actor = {
  adminUserId: 4,
  email: "support@munib.test",
  role: "support" as const,
  ipAddress: "203.0.113.9",
};

/** In-memory audit table + inline scheduler. */
function fakeDeps(overrides: Partial<PiiAuditDeps> = {}) {
  const rows: (AuditInput & { at: Date })[] = [];
  let clock = new Date("2026-11-30T10:00:00Z");
  const deps: PiiAuditDeps = {
    isPrefetch: false,
    secret: SECRET,
    now: () => clock,
    async hasRecent(entry, since) {
      return rows.some(
        (r) =>
          r.adminUserId === entry.adminUserId &&
          r.action === entry.action &&
          r.targetType === entry.targetType &&
          r.targetId === entry.targetId &&
          r.at >= since,
      );
    },
    async write(entry) {
      rows.push({ ...entry, at: clock });
    },
    schedule: (task) => {
      pending.push(task());
    },
    logError: vi.fn(),
    ...overrides,
  };
  const pending: Promise<void>[] = [];
  return {
    rows,
    deps,
    flush: () => Promise.all(pending.splice(0)),
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe("detail views", () => {
  it.each([
    ["view_user", "user"],
    ["view_content_report", "content_report"],
    ["view_contact_message", "contact_message"],
    ["view_oss_failure", "oss_failure"],
  ] as const)("records %s with who, record type + id", async (action, targetType) => {
    const { rows, deps, flush } = fakeDeps();
    const event = identityViewEvent("support", { action, targetType, targetId: "rec-1" });
    expect(event).not.toBeNull();
    if (!event) return;
    expect(recordPersonalDataAccess(actor, event, deps)).toBe("scheduled");
    await flush();
    expect(rows).toEqual([
      expect.objectContaining({
        adminUserId: 4,
        adminEmail: "support@munib.test",
        adminRole: "support",
        action,
        targetType,
        targetId: "rec-1",
        ipAddress: "203.0.113.9",
      }),
    ]);
  });

  it("is a no-op for roles that see identifiers as hidden, and for records without a user", () => {
    for (const role of ["ops", "content", "analytics"] as const) {
      expect(
        identityViewEvent(role, {
          action: "view_content_report",
          targetType: "content_report",
          targetId: "r",
        }),
      ).toBeNull();
    }
    expect(
      identityViewEvent(
        "super_admin",
        { action: "view_oss_failure", targetType: "oss_failure", targetId: "f" },
        { hasIdentity: false },
      ),
    ).toBeNull();
  });
});

describe("identity searches", () => {
  it("stores a keyed hash of the query, never the raw text", async () => {
    const { rows, deps, flush } = fakeDeps();
    const event = identitySearchEvent("support", {
      module: "users",
      query: "Alice@Example.com",
      resultCount: 3,
      hasMore: false,
    });
    if (!event) throw new Error("expected a search event");
    recordPersonalDataAccess(actor, event, deps);
    await flush();
    const [row] = rows;
    if (!row) throw new Error("expected an audit row");
    expect(JSON.stringify(row).toLowerCase()).not.toContain("alice");
    expect(row).toMatchObject({
      action: "search_personal_data",
      targetType: "users",
      targetId: searchQueryHash("alice@example.com", SECRET),
      metadata: { module: "users", resultCount: 3, hasMore: false, hash: "hmac-sha256-v1" },
    });
  });

  it("hashes the same text the same way (case / spacing folded) and differs per secret", () => {
    const a = searchQueryHash("  Alice@Example.com ", SECRET);
    expect(a).toBe(searchQueryHash("alice@example.com", SECRET));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(searchQueryHash("bob@example.com", SECRET));
    expect(a).not.toBe(searchQueryHash("alice@example.com", `${SECRET}x`));
  });

  it("skips empty searches and roles whose search cannot match identity", () => {
    expect(
      identitySearchEvent("support", { module: "users", query: "   ", resultCount: 0 }),
    ).toBeNull();
    expect(
      identitySearchEvent("support", { module: "feedback", query: undefined, resultCount: 0 }),
    ).toBeNull();
    expect(
      identitySearchEvent("analytics", { module: "feedback", query: "crash", resultCount: 2 }),
    ).toBeNull();
  });

  it("keeps nothing about the text when no secret is configured", () => {
    const entry = buildPiiAuditEntry(
      actor,
      { kind: "search", module: "reports", query: "alice@example.com", resultCount: 1 },
      undefined,
    );
    expect(entry?.targetId).toBe("unavailable");
    expect(JSON.stringify(entry)).not.toContain("alice");
  });

  it("labels search rows in the audit log without the query", () => {
    expect(
      describePiiAuditTarget({
        action: "search_personal_data",
        targetType: "users",
        targetId: "abcdef0123456789",
        metadata: { resultCount: 7 },
      }),
    ).toBe("users search · 7 results · query hash abcdef0123…");
    expect(
      describePiiAuditTarget({
        action: "view_user",
        targetType: "user",
        targetId: "u",
        metadata: null,
      }),
    ).toBeNull();
  });
});

describe("de-duplication, prefetch and failures", () => {
  const view = { kind: "view", action: "view_user", targetType: "user", targetId: "u-1" } as const;

  it("does not log the same admin re-rendering the same record within a minute", async () => {
    const t = fakeDeps();
    recordPersonalDataAccess(actor, view, t.deps);
    await t.flush();
    t.advance(30_000);
    recordPersonalDataAccess(actor, view, t.deps);
    await t.flush();
    expect(t.rows).toHaveLength(1);
    t.advance(PII_AUDIT_DEDUPE_MS);
    recordPersonalDataAccess(actor, view, t.deps);
    await t.flush();
    expect(t.rows).toHaveLength(2);
  });

  it("logs a different record or a different admin separately", async () => {
    const t = fakeDeps();
    recordPersonalDataAccess(actor, view, t.deps);
    recordPersonalDataAccess(actor, { ...view, targetId: "u-2" }, t.deps);
    recordPersonalDataAccess({ ...actor, adminUserId: 9 }, view, t.deps);
    await t.flush();
    expect(t.rows).toHaveLength(3);
  });

  it("writes nothing for a router prefetch", async () => {
    const t = fakeDeps({ isPrefetch: true });
    expect(recordPersonalDataAccess(actor, view, t.deps)).toBe("skipped_prefetch");
    await t.flush();
    expect(t.rows).toHaveLength(0);
    expect(isPrefetchRequest(new Headers({ "next-router-prefetch": "1" }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ "next-router-segment-prefetch": "/_tree" }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ "sec-purpose": "prefetch;prerender" }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ rsc: "1" }))).toBe(false);
  });

  it("never fails the page when the audit write fails — logs and continues", async () => {
    const logError = vi.fn();
    const t = fakeDeps({
      logError,
      write: async () => {
        throw new Error("connection terminated");
      },
    });
    expect(() => recordPersonalDataAccess(actor, view, t.deps)).not.toThrow();
    await expect(t.flush()).resolves.toBeDefined();
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("connection terminated"));
  });
});

describe("edge cases", () => {
  const view = { kind: "view", action: "view_user", targetType: "user", targetId: "u-1" } as const;

  it("skips a search whose query is blank without scheduling anything", () => {
    const t = fakeDeps({ schedule: vi.fn() });
    expect(
      recordPersonalDataAccess(
        actor,
        { kind: "search", module: "users", query: "  \t ", resultCount: 0 },
        t.deps,
      ),
    ).toBe("skipped_empty");
    expect(t.deps.schedule).not.toHaveBeenCalled();
  });

  it("uses the current time for the dedupe window when no clock is injected", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
    try {
      const hasRecent = vi.fn(async () => false);
      const t = fakeDeps({ now: undefined, hasRecent });
      recordPersonalDataAccess(actor, view, t.deps);
      await t.flush();
      expect(hasRecent).toHaveBeenCalledWith(
        expect.objectContaining({ targetId: "u-1" }),
        new Date(Date.parse("2026-11-30T12:00:00Z") - PII_AUDIT_DEDUPE_MS),
      );
      expect(t.rows).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("logs 'unknown error' to console.error when a non-Error is thrown and no logger is given", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const t = fakeDeps({
        logError: undefined,
        hasRecent: async () => {
          throw "socket closed";
        },
      });
      recordPersonalDataAccess(actor, view, t.deps);
      await t.flush();
      expect(consoleError).toHaveBeenCalledWith(
        "[admin audit] personal-data view not recorded: unknown error",
      );
      expect(t.rows).toHaveLength(0);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("labels search rows with missing target type, hash or result count", () => {
    expect(
      describePiiAuditTarget({
        action: "search_personal_data",
        targetType: null,
        targetId: null,
        metadata: null,
      }),
    ).toBe("? search · ? results · query hash —");
    expect(
      describePiiAuditTarget({
        action: "search_personal_data",
        targetType: "reports",
        targetId: "",
        metadata: { resultCount: "7" },
      }),
    ).toBe("reports search · ? results · query hash —");
  });

  it("treats a purpose: prefetch header as a prefetch", () => {
    expect(isPrefetchRequest(new Headers({ purpose: "prefetch" }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ purpose: "navigate" }))).toBe(false);
  });
});
