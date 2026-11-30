import AsyncStorage from "@react-native-async-storage/async-storage";

import { PrayerRepository } from "@/db";

import { AUTO_QAZA_MAX_LOOKBACK_MS } from "@/lib/auto-qaza/rules";

import {
  commandIssuedAt,
  ENQUEUED_AT_MAX_AGE_MS,
  handleExternalCommand,
  MARK_COMMAND_MAX_DAYS_BACK,
} from "./handle-external-command";
import type { ExternalCommand } from "./types";

type TrackerState = {
  isReady: boolean;
  load: jest.Mock;
  excusedReason: string | null;
  date: string;
  prayerStatus: Record<string, string>;
  setPrayerStatusOnDate: jest.Mock;
};

const mockTracker: { state: TrackerState } = { state: {} as TrackerState };
const mockLocation = { state: { isReady: true, load: jest.fn(), location: { lat: 0 } } };
const mockResolveMarkable = jest.fn();

jest.mock("@/stores/tracker-store", () => ({
  trackerStore: { getState: () => mockTracker.state },
}));
jest.mock("@/stores/location-store", () => ({
  locationStore: { getState: () => mockLocation.state },
}));
const mockComputeTimes = jest.fn((): unknown => {
  throw new Error("no location");
});
jest.mock("@/lib/location", () => ({
  ...jest.requireActual("@/lib/location"),
  computeLocationPrayerTimes: () => mockComputeTimes(),
}));
jest.mock("./resolve-markable-prayer", () => ({
  ...jest.requireActual("./resolve-markable-prayer"),
  resolveMarkableObligatoryPrayer: (...args: unknown[]) => mockResolveMarkable(...args),
}));

const TODAY = "2026-07-03";
const YESTERDAY = "2026-07-02";
/** Local wall-clock instant on TODAY. */
const local = (hours: number, minutes = 0) => new Date(2026, 6, 3, hours, minutes);
const AFTERNOON = local(15);
/** 00:20 — after midnight, before Fajr: last night's Isha is still running. */
const AFTER_MIDNIGHT = local(0, 20);

/** Today's times (local wall clock), with Fajr at 04:00. */
const TIMES = {
  fajr: local(4),
  sunrise: local(5, 30),
  dhuhr: local(12),
  asr: local(15, 30),
  maghrib: local(19),
  isha: local(20, 30),
};

const markPrayer = (overrides: Partial<Extract<ExternalCommand, { type: "mark-prayer" }>> = {}) =>
  ({ type: "mark-prayer", prayerId: "asr", date: TODAY, ...overrides }) as ExternalCommand;

const run = (command: ExternalCommand, now: Date = AFTERNOON) =>
  handleExternalCommand(command, { now });

function setup(overrides: Partial<TrackerState> = {}) {
  mockTracker.state = {
    isReady: true,
    load: jest.fn(async () => undefined),
    excusedReason: null,
    date: TODAY,
    prayerStatus: {},
    setPrayerStatusOnDate: jest.fn(async () => undefined),
    ...overrides,
  };
  mockLocation.state = {
    isReady: true,
    load: jest.fn(async () => undefined),
    location: { lat: 0 },
  };
  mockResolveMarkable.mockReset().mockReturnValue("dhuhr");
  return mockTracker.state;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockComputeTimes.mockReset().mockImplementation(() => {
    throw new Error("no location");
  });
});

describe("handleExternalCommand", () => {
  it("defers without touching stores when locked", async () => {
    const tracker = setup();
    expect(await handleExternalCommand({ type: "mark-current-obligatory" }, { defer: true })).toBe(
      "deferred",
    );
    expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
  });

  it("loads stores that are not ready yet", async () => {
    const tracker = setup({ isReady: false });
    mockLocation.state.isReady = false;
    tracker.load.mockImplementation(async () => {
      tracker.isReady = true;
    });
    await run(markPrayer());
    expect(tracker.load).toHaveBeenCalled();
    expect(mockLocation.state.load).toHaveBeenCalled();
  });

  it("fails when the tracker never becomes ready", async () => {
    setup({ isReady: false });
    expect(await run(markPrayer())).toEqual({ ok: false, reason: "not_ready" });
  });

  it("refuses while excused", async () => {
    setup({ excusedReason: "travel" });
    expect(await run(markPrayer())).toEqual({ ok: false, reason: "excused" });
    expect(await run({ type: "mark-current-obligatory" })).toEqual({
      ok: false,
      reason: "excused",
    });
  });

  it("marks the current markable Salah", async () => {
    const tracker = setup();
    expect(await run({ type: "mark-current-obligatory" })).toEqual({
      ok: true,
      prayerId: "dhuhr",
      date: TODAY,
      previous: "pending",
    });
    expect(mockResolveMarkable).toHaveBeenCalledWith({ lat: 0 }, AFTERNOON, {});
    expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "dhuhr", "completed");
  });

  it("reports already_done when nothing is markable", async () => {
    setup();
    mockResolveMarkable.mockReturnValue(null);
    expect(await run({ type: "mark-current-obligatory" })).toEqual({
      ok: false,
      reason: "already_done",
    });
  });

  it("marks a specific Salah for today", async () => {
    const tracker = setup({ prayerStatus: { asr: "delayed" } });
    expect(await run(markPrayer())).toEqual({
      ok: true,
      prayerId: "asr",
      date: TODAY,
      previous: "delayed",
    });
    expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "asr", "completed");
  });

  it.each([
    ["two days back (stale)", markPrayer({ date: "2026-07-01" }), "invalid_date"],
    ["tomorrow (future)", markPrayer({ date: "2026-07-04" }), "invalid_date"],
    ["a malformed date", markPrayer({ date: "07/03/2026" }), "invalid_date"],
    ["a missing date", markPrayer({ date: undefined as never }), "invalid_date"],
    ["a non-obligatory prayer", markPrayer({ prayerId: "witr" as never }), "invalid_prayer"],
    ["a route command", { type: "open-route", href: "/" } as ExternalCommand, "invalid_prayer"],
  ])("rejects %s", async (_label, command, reason) => {
    const tracker = setup();
    expect(await run(command)).toEqual({ ok: false, reason });
    expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
  });

  it("accepts exactly one day back", () => {
    expect(MARK_COMMAND_MAX_DAYS_BACK).toBe(1);
  });

  it("reports an already-completed Salah without writing", async () => {
    const tracker = setup({ prayerStatus: { asr: "completed" } });
    expect(await run(markPrayer())).toEqual({
      ok: true,
      prayerId: "asr",
      date: TODAY,
      alreadyCompleted: true,
    });
    expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
  });

  it("uses the clock's day, not a tracker that hasn't rolled over yet", async () => {
    const tracker = setup({ date: YESTERDAY, prayerStatus: { asr: "completed" } });
    expect(await run(markPrayer())).toEqual({
      ok: true,
      prayerId: "asr",
      date: TODAY,
      previous: "pending",
    });
    expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "asr", "completed");
  });

  describe("yesterday's Salah (MOB-Q-1)", () => {
    it("marks yesterday's Isha from a reminder tapped after midnight", async () => {
      // Today's (unrelated) Isha is already in the tracker's map: it must not be read.
      const tracker = setup({ prayerStatus: { isha: "completed" } });
      mockComputeTimes.mockReturnValue(TIMES);
      expect(await run(markPrayer({ prayerId: "isha", date: YESTERDAY }), AFTER_MIDNIGHT)).toEqual({
        ok: true,
        prayerId: "isha",
        date: YESTERDAY,
        previous: "pending",
      });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(YESTERDAY, "isha", "completed");
    });

    it("marks it when an iOS tap is only drained the next afternoon", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      expect(await run(markPrayer({ prayerId: "isha", date: YESTERDAY }))).toMatchObject({
        ok: true,
        date: YESTERDAY,
      });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(YESTERDAY, "isha", "completed");
    });

    it("clears an auto-qaza Missed on that day (previous status from its log)", async () => {
      const tracker = setup();
      await PrayerRepository.setStatus("isha", YESTERDAY, "missed", {
        qazaDebtAdded: true,
        autoQaza: true,
      });
      expect(await run(markPrayer({ prayerId: "isha", date: YESTERDAY }))).toEqual({
        ok: true,
        prayerId: "isha",
        date: YESTERDAY,
        previous: "missed",
      });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(YESTERDAY, "isha", "completed");
    });

    it("reports yesterday's already-completed Salah without writing", async () => {
      const tracker = setup();
      await PrayerRepository.setStatus("isha", YESTERDAY, "completed");
      expect(await run(markPrayer({ prayerId: "isha", date: YESTERDAY }))).toEqual({
        ok: true,
        prayerId: "isha",
        date: YESTERDAY,
        alreadyCompleted: true,
      });
      expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
    });

    it("refuses when that day was excused", async () => {
      const tracker = setup();
      await PrayerRepository.setFlags("isha", YESTERDAY, {
        isExcused: true,
        excusedReason: "travel",
      });
      expect(await run(markPrayer({ prayerId: "isha", date: YESTERDAY }))).toEqual({
        ok: false,
        reason: "excused",
      });
      expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
    });

    it("a widget / Siri 'Mark Isha' dated today but before Fajr marks last night's", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      expect(await run(markPrayer({ prayerId: "isha" }), AFTER_MIDNIGHT)).toEqual({
        ok: true,
        prayerId: "isha",
        date: YESTERDAY,
        previous: "pending",
      });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(YESTERDAY, "isha", "completed");
    });

    it("'Mark current' between midnight and Fajr marks last night's Isha, not tonight's", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      mockResolveMarkable.mockReturnValue("isha");
      expect(await run({ type: "mark-current-obligatory" }, AFTER_MIDNIGHT)).toMatchObject({
        ok: true,
        prayerId: "isha",
        date: YESTERDAY,
      });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(YESTERDAY, "isha", "completed");
    });

    it("'Mark current' at Isha in the evening stays on today", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      mockResolveMarkable.mockReturnValue("isha");
      await run({ type: "mark-current-obligatory" }, local(21));
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "isha", "completed");
    });
  });

  describe("named Salah before its Adhan", () => {
    it("refuses to mark a Salah whose time has not begun", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      expect(await run(markPrayer({ prayerId: "asr" }), local(12))).toEqual({
        ok: false,
        reason: "not_started",
      });
      expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
    });

    it("refuses today's Fajr before its time, even after midnight", async () => {
      setup();
      mockComputeTimes.mockReturnValue(TIMES);
      expect(await run(markPrayer({ prayerId: "fajr" }), AFTER_MIDNIGHT)).toEqual({
        ok: false,
        reason: "not_started",
      });
    });

    it("marks it once the Adhan has passed", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      expect(await run(markPrayer({ prayerId: "asr" }), local(16))).toMatchObject({
        ok: true,
        prayerId: "asr",
        date: TODAY,
      });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "asr", "completed");
    });
  });

  describe("native enqueuedAt stamp (MOB-Q-1 follow-up)", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const TWO_DAYS_AGO = "2026-07-01";
    /** 21:00 two days ago — Isha's time on TWO_DAYS_AGO. */
    const TWO_DAYS_AGO_EVENING = new Date(2026, 6, 1, 21, 0);

    it("trusts the stamp for at most the auto-qaza look-back", () => {
      expect(ENQUEUED_AT_MAX_AGE_MS).toBe(AUTO_QAZA_MAX_LOOKBACK_MS);
      expect(ENQUEUED_AT_MAX_AGE_MS).toBe(7 * DAY_MS);
    });

    it.each([
      ["no stamp (older native build / queued before an update)", undefined, AFTERNOON],
      ["a stamp in the future (clock went back)", AFTERNOON.getTime() + 60_000, AFTERNOON],
      ["a stamp older than the limit", AFTERNOON.getTime() - ENQUEUED_AT_MAX_AGE_MS - 1, AFTERNOON],
      ["a non-numeric stamp", "2026-07-03T10:00:00Z" as never, AFTERNOON],
      ["a NaN stamp", Number.NaN, AFTERNOON],
      ["a stamp at the limit", AFTERNOON.getTime() - ENQUEUED_AT_MAX_AGE_MS, null],
      ["an hour-old stamp", AFTERNOON.getTime() - 3_600_000, null],
    ] as const)("commandIssuedAt with %s", (_label, enqueuedAt, expected) => {
      const command = { type: "mark-current-obligatory", enqueuedAt } as ExternalCommand;
      expect(commandIssuedAt(command, AFTERNOON)).toEqual(
        expected ?? new Date(enqueuedAt as number),
      );
    });

    it("accepts a named mark drained two days later when it was issued on its day", async () => {
      const tracker = setup();
      const command = markPrayer({
        prayerId: "isha",
        date: TWO_DAYS_AGO,
        enqueuedAt: TWO_DAYS_AGO_EVENING.getTime(),
      });
      expect(await run(command)).toEqual({
        ok: true,
        prayerId: "isha",
        date: TWO_DAYS_AGO,
        previous: "pending",
      });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TWO_DAYS_AGO, "isha", "completed");
    });

    it("still rejects that mark without a stamp (legacy behaviour unchanged)", async () => {
      const tracker = setup();
      expect(await run(markPrayer({ prayerId: "isha", date: TWO_DAYS_AGO }))).toEqual({
        ok: false,
        reason: "invalid_date",
      });
      expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
    });

    it.each([
      ["in the future", AFTERNOON.getTime() + DAY_MS],
      ["older than the limit", AFTERNOON.getTime() - ENQUEUED_AT_MAX_AGE_MS - 60_000],
    ])("ignores a stamp %s and judges the mark at drain time", async (_label, enqueuedAt) => {
      setup();
      expect(await run(markPrayer({ prayerId: "isha", date: TWO_DAYS_AGO, enqueuedAt }))).toEqual({
        ok: false,
        reason: "invalid_date",
      });
      // The same stamp on a mark for today is judged now, as before.
      expect(await run(markPrayer({ enqueuedAt }))).toMatchObject({ ok: true, date: TODAY });
    });

    it("accepts one day before the issue day, rejects two", async () => {
      setup();
      const enqueuedAt = TWO_DAYS_AGO_EVENING.getTime();
      expect(
        await run(markPrayer({ prayerId: "isha", date: "2026-06-30", enqueuedAt })),
      ).toMatchObject({ ok: true, date: "2026-06-30" });
      const command = markPrayer({
        prayerId: "isha",
        date: "2026-06-29",
        enqueuedAt: TWO_DAYS_AGO_EVENING.getTime(),
      });
      expect(await run(command)).toEqual({ ok: false, reason: "invalid_date" });
    });

    it("resolves 'mark current' at the tap, not at the drain", async () => {
      const tracker = setup();
      mockResolveMarkable.mockReturnValue("isha");
      const tappedAt = new Date(2026, 6, 2, 23, 55);
      const result = await run(
        { type: "mark-current-obligatory", source: "widget", enqueuedAt: tappedAt.getTime() },
        local(6, 30),
      );
      expect(result).toMatchObject({ ok: true, prayerId: "isha", date: YESTERDAY });
      // Yesterday's statuses (from the log), resolved at 23:55 — not this morning's Fajr.
      expect(mockResolveMarkable).toHaveBeenCalledWith({ lat: 0 }, tappedAt, {});
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(YESTERDAY, "isha", "completed");
    });

    it("judges 'not started' at the tap: an Asr tapped before its Adhan stays refused", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      const command = markPrayer({ prayerId: "asr", enqueuedAt: local(12).getTime() });
      expect(await run(command, local(16))).toEqual({ ok: false, reason: "not_started" });
      expect(tracker.setPrayerStatusOnDate).not.toHaveBeenCalled();
    });

    it("marks an Asr tapped after its Adhan even when drained later", async () => {
      const tracker = setup();
      mockComputeTimes.mockReturnValue(TIMES);
      const command = markPrayer({ prayerId: "asr", enqueuedAt: local(16).getTime() });
      expect(await run(command, local(18))).toMatchObject({ ok: true, date: TODAY });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "asr", "completed");
    });
  });
});

describe("handleExternalCommand edges", () => {
  it("never blocks a named mark on a polar day whose times don't all occur", async () => {
    const tracker = setup();
    mockComputeTimes.mockReturnValue({ ...TIMES, isha: new Date(Number.NaN) });
    // 12:00 is before this day's Asr Adhan, but the day's times are unusable.
    expect(await run(markPrayer({ prayerId: "asr" }), local(12))).toMatchObject({
      ok: true,
      prayerId: "asr",
      date: TODAY,
    });
    expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "asr", "completed");
  });

  it("judges a command without options at the current time", async () => {
    jest.useFakeTimers({
      now: AFTERNOON,
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    });
    try {
      const tracker = setup();
      expect(await handleExternalCommand(markPrayer())).toMatchObject({ ok: true, date: TODAY });
      expect(tracker.setPrayerStatusOnDate).toHaveBeenCalledWith(TODAY, "asr", "completed");
    } finally {
      jest.useRealTimers();
    }
  });
});
