import { describe, expect, it } from "vitest";
import {
  BROADCAST_STALLED_AFTER_MS,
  type BroadcastHistoryRow,
  broadcastDuplicateDraft,
  broadcastRowActionState,
  broadcastShortfall,
  formatBroadcastSchedule,
  isBroadcastStalled,
  parseBroadcastHistoryFilters,
  percentOf,
} from "./broadcastHistory";

const NOW = new Date("2026-12-21T12:00:00Z");

function row(overrides: Partial<BroadcastHistoryRow> = {}): BroadcastHistoryRow {
  return {
    status: "processing",
    scheduleMode: "immediate",
    scheduledAt: null,
    scheduledWallClock: null,
    startedAt: new Date(NOW.getTime() - 60_000),
    createdAt: new Date(NOW.getTime() - 120_000),
    totalUsers: 100,
    usersProcessed: 40,
    ...overrides,
  };
}

describe("parseBroadcastHistoryFilters", () => {
  it("keeps allow-listed values and a trimmed search", () => {
    expect(
      parseBroadcastHistoryFilters({
        status: "failed",
        mode: "user_local",
        category: "reminder",
        q: "  ramadan ",
      }),
    ).toEqual({ status: "failed", scheduleMode: "user_local", category: "reminder", q: "ramadan" });
  });

  it("drops unknown values and blank search", () => {
    expect(
      parseBroadcastHistoryFilters({ status: "deleted", mode: "x", category: "", q: "  " }),
    ).toEqual({ status: undefined, scheduleMode: undefined, category: undefined, q: undefined });
  });
});

describe("isBroadcastStalled", () => {
  const old = new Date(NOW.getTime() - BROADCAST_STALLED_AFTER_MS - 1);

  it("flags an immediate send still active 30+ minutes after it started", () => {
    expect(isBroadcastStalled(row({ startedAt: old }), NOW)).toBe(true);
    expect(
      isBroadcastStalled(row({ status: "pending", startedAt: null, createdAt: old }), NOW),
    ).toBe(true);
  });

  it("never flags recent, finished or scheduled sends", () => {
    expect(isBroadcastStalled(row(), NOW)).toBe(false);
    expect(isBroadcastStalled(row({ status: "completed", startedAt: old }), NOW)).toBe(false);
    expect(isBroadcastStalled(row({ scheduleMode: "user_local", startedAt: old }), NOW)).toBe(
      false,
    );
  });
});

describe("broadcastRowActionState", () => {
  it("offers Process now + Cancel for an active immediate send", () => {
    expect(broadcastRowActionState(row(), NOW)).toEqual({
      canCancel: true,
      canResume: false,
      canProcessNow: true,
    });
  });

  it("never offers Resume / Process now on a healthy user_local send", () => {
    expect(broadcastRowActionState(row({ scheduleMode: "user_local" }), NOW)).toEqual({
      canCancel: true,
      canResume: false,
      canProcessNow: false,
    });
  });

  it("offers Process now for fixed_utc only once it is due", () => {
    const future = row({
      status: "scheduled",
      scheduleMode: "fixed_utc",
      scheduledAt: new Date(NOW.getTime() + 60_000),
    });
    expect(broadcastRowActionState(future, NOW).canProcessNow).toBe(false);
    const due = { ...future, scheduledAt: new Date(NOW.getTime() - 60_000) };
    expect(broadcastRowActionState(due, NOW).canProcessNow).toBe(true);
  });

  it("offers only Resume on a failed send, nothing on a finished one", () => {
    expect(broadcastRowActionState(row({ status: "failed" }), NOW)).toEqual({
      canCancel: false,
      canResume: true,
      canProcessNow: false,
    });
    expect(broadcastRowActionState(row({ status: "completed" }), NOW)).toEqual({
      canCancel: false,
      canResume: false,
      canProcessNow: false,
    });
  });
});

describe("formatBroadcastSchedule", () => {
  it("labels each mode with its time", () => {
    expect(formatBroadcastSchedule(row())).toEqual({ label: "Immediately", detail: null });
    expect(
      formatBroadcastSchedule(
        row({ scheduleMode: "fixed_utc", scheduledAt: new Date("2026-12-24T09:05:00Z") }),
      ),
    ).toEqual({ label: "Fixed time (UTC)", detail: "2026-12-24 09:05 UTC" });
    expect(
      formatBroadcastSchedule(
        row({
          scheduleMode: "user_local",
          scheduledWallClock: { year: 2026, month: 1, day: 2, hour: 7, minute: 0 },
        }),
      ),
    ).toEqual({ label: "Each user's local time", detail: "2026-01-02 07:00 local" });
  });

  it("humanises an unknown stored mode without a detail", () => {
    expect(formatBroadcastSchedule(row({ scheduleMode: "legacy_batch_mode" }))).toEqual({
      label: "legacy batch mode",
      detail: null,
    });
  });
});

describe("broadcastShortfall / percentOf", () => {
  it("counts users a completed send never reached", () => {
    expect(broadcastShortfall(row({ status: "completed" }))).toBe(60);
    expect(broadcastShortfall(row())).toBe(0);
    expect(broadcastShortfall(row({ status: "completed", totalUsers: null }))).toBe(0);
  });

  it("rounds a share and guards a zero base", () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(5, 0)).toBeNull();
  });
});

describe("broadcastDuplicateDraft", () => {
  const source = {
    category: "reminder" as const,
    title: "Jumu'ah",
    subtitle: null,
    body: "Read al-Kahf",
    filters: { locales: ["ar"] },
    sendInApp: true,
    sendPush: false,
    linkType: "internal" as const,
    externalUrl: null,
    routeData: { broadcastId: 3, href: "/quran" },
  };

  it("copies content, targeting, channels and the internal screen", () => {
    expect(broadcastDuplicateDraft(source)).toEqual({
      category: "reminder",
      title: "Jumu'ah",
      subtitle: "",
      body: "Read al-Kahf",
      filters: { locales: ["ar"] },
      sendInApp: true,
      sendPush: false,
      linkType: "internal",
      internalScreen: "/quran",
      externalUrl: "",
    });
  });

  it("falls back to the dashboard for an unknown stored href", () => {
    expect(
      broadcastDuplicateDraft({ ...source, routeData: { href: "/admin" } }).internalScreen,
    ).toBe("/");
  });

  it("starts from no targeting when the source had no filters", () => {
    expect(broadcastDuplicateDraft({ ...source, filters: null }).filters).toEqual({});
  });
});
