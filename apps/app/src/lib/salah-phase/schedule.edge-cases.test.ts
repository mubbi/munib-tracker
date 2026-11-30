import type { WidgetSnapshot } from "@/lib/appSurfaces/widgets/types";
import { buildWidgetSnapshot } from "@/test-support/fixtures/widgets";

import {
  actionForPhase,
  buildSalahPhaseSchedule,
  isSalahImminent,
  resolveSalahPhase,
  SALAH_PHASE_AFTER_WINDOW_MS,
  SALAH_PHASE_MARK_WINDOW_MS,
  snapshotForNextPrayerArrival,
} from "./schedule";

const NOW = new Date("2026-07-06T12:00:00.000Z");
const NOW_MS = NOW.getTime();
const MIN = 60_000;

/** Dhuhr was `currentAgoMin` minutes ago (0 = none); Asr is `nextInMin` minutes away. */
function snapshotAt({
  currentAgoMin = 0,
  nextInMin = 180,
  followingName = "",
  followingTime = "",
  rows = [] as WidgetSnapshot["schedule"]["rows"],
  locationDenied = false,
}: {
  currentAgoMin?: number;
  nextInMin?: number;
  followingName?: string;
  followingTime?: string;
  rows?: WidgetSnapshot["schedule"]["rows"];
  locationDenied?: boolean;
} = {}): WidgetSnapshot {
  return buildWidgetSnapshot({
    locationDenied,
    nextPrayer: {
      prayerId: "asr",
      prayerName: "Asr",
      prayerTime: "15:00",
      prayerTimeLabel: "Asr at 15:00",
      targetTimeMs: NOW_MS + nextInMin * MIN,
      currentPrayerId: currentAgoMin ? "dhuhr" : "",
      currentPrayerName: currentAgoMin ? "Dhuhr" : "",
      currentPrayerTime: currentAgoMin ? "11:50" : "",
      currentPrayerTimeLabel: currentAgoMin ? "Dhuhr at 11:50" : "",
      currentPrayerAtMs: currentAgoMin ? NOW_MS - currentAgoMin * MIN : 0,
      followingName,
      followingTime,
    } as Partial<WidgetSnapshot["nextPrayer"]>,
    schedule: { rows } as Partial<WidgetSnapshot["schedule"]>,
  } as never);
}

const row = (id: string, status: string) =>
  ({ id, name: id, time: "", status }) as unknown as WidgetSnapshot["schedule"]["rows"][number];

afterEach(() => jest.useRealTimers());

describe("resolveSalahPhase", () => {
  it("defaults to the current time", () => {
    jest.useFakeTimers({ now: NOW });
    expect(resolveSalahPhase(snapshotAt({ currentAgoMin: 5 }))).toBe("markSalah");
  });

  it("moves to after-Salah once the current Salah is marked", () => {
    const snapshot = snapshotAt({ currentAgoMin: 5, rows: [row("dhuhr", "completed")] });
    expect(resolveSalahPhase(snapshot, NOW)).toBe("afterSalah");
  });
});

describe("actionForPhase", () => {
  it("an ended session points at the tracker with the mark label", () => {
    const snapshot = snapshotAt();
    const action = actionForPhase("ended", snapshot);
    expect(action.actionLabel).toBe(snapshot.strings.markSalah);
    expect(action.webPath).toBe("/tracker");
    expect(action.actionDeepLink).toMatch(/\/tracker$/);
  });
});

describe("snapshotForNextPrayerArrival", () => {
  it("makes the next Salah current and keeps its name without a following Salah", () => {
    const shifted = snapshotForNextPrayerArrival(
      snapshotAt({
        currentAgoMin: 30,
        rows: [row("dhuhr", "pending"), row("asr", "pending"), row("maghrib", "pending")],
      }),
    );
    expect(shifted.nextPrayer).toMatchObject({
      currentPrayerId: "asr",
      currentPrayerName: "Asr",
      prayerId: "asr",
      prayerName: "Asr",
      prayerTime: "15:00",
      prayerTimeLabel: "Asr at 15:00",
    });
    expect(shifted.schedule.rows.map((r) => [r.id, r.status])).toEqual([
      ["dhuhr", "completed"],
      ["asr", "active"],
      ["maghrib", "pending"],
    ]);
  });

  it("names the following Salah when one is known", () => {
    const shifted = snapshotForNextPrayerArrival(
      snapshotAt({ followingName: "Maghrib", followingTime: "19:10" }),
    );
    expect(shifted.nextPrayer).toMatchObject({
      prayerId: "following",
      prayerName: "Maghrib",
      prayerTime: "19:10",
      prayerTimeLabel: "Asr at 19:10",
    });
  });
});

describe("buildSalahPhaseSchedule", () => {
  const input = (snapshot: WidgetSnapshot) => ({
    snapshot,
    sessionId: "s1",
    stopLabel: "Stop",
    now: NOW,
  });

  it("schedules nothing without a location", () => {
    expect(buildSalahPhaseSchedule(input(snapshotAt({ locationDenied: true })))).toEqual([]);
  });

  it("defaults to the current time and the activity horizon", () => {
    jest.useFakeTimers({ now: NOW });
    const boundaries = buildSalahPhaseSchedule({
      snapshot: snapshotAt({ nextInMin: 60 }),
      sessionId: "s1",
      stopLabel: "Stop",
    });
    expect(boundaries.map((b) => b.phase)).toEqual(["markSalah", "afterSalah", "upcoming"]);
    expect(boundaries[0]?.executeAt).toBe(new Date(NOW_MS + 60 * MIN).toISOString());
  });

  it("re-queues the arrival of a Salah that started a few minutes ago", () => {
    const boundaries = buildSalahPhaseSchedule(input(snapshotAt({ nextInMin: -10 })));
    expect(boundaries[0]).toMatchObject({
      phase: "markSalah",
      executeAt: new Date(NOW_MS - 10 * MIN).toISOString(),
      prayerId: "asr",
    });
  });

  it("drops flips older than the after-Salah window", () => {
    const boundaries = buildSalahPhaseSchedule(
      input(snapshotAt({ currentAgoMin: 120, nextInMin: 600 })),
    );
    // Nothing due recently and Asr is past the horizon.
    expect(boundaries).toEqual([]);
  });

  it("skips a next Salah with no finite time", () => {
    const snapshot = snapshotAt();
    snapshot.nextPrayer.targetTimeMs = Number.POSITIVE_INFINITY;
    expect(buildSalahPhaseSchedule(input(snapshot))).toEqual([]);
  });

  it("keeps windows of the current Salah that are still ahead", () => {
    const boundaries = buildSalahPhaseSchedule(
      input(snapshotAt({ currentAgoMin: 5, nextInMin: 600 })),
    );
    expect(boundaries.map((b) => [b.phase, b.executeAt])).toEqual([
      ["afterSalah", new Date(NOW_MS - 5 * MIN + SALAH_PHASE_MARK_WINDOW_MS).toISOString()],
      ["upcoming", new Date(NOW_MS - 5 * MIN + SALAH_PHASE_AFTER_WINDOW_MS).toISOString()],
    ]);
  });
});

describe("isSalahImminent", () => {
  it("is true inside a phase window (default now)", () => {
    jest.useFakeTimers({ now: NOW });
    expect(isSalahImminent(snapshotAt({ currentAgoMin: 5 }))).toBe(true);
  });

  it.each([
    [20, true],
    [30, true],
    [31, false],
    [-1, false],
  ])("upcoming Salah in %i min → %p", (minutes, expected) => {
    expect(isSalahImminent(snapshotAt({ nextInMin: minutes }), NOW)).toBe(expected);
  });
});
