import { describe, expect, it } from "vitest";
import {
  effectiveTimeZone,
  isKnownTimeZone,
  isScheduleInPast,
  SCHEDULE_PAST_GRACE_MINUTES,
  USER_LOCAL_DELIVERY_WINDOW_MINUTES,
  userLocalBroadcastSpan,
  type ZonePhase,
  zoneDueInstant,
  zonePhase,
} from "./localTime";

const at = (iso: string) => new Date(iso);
const wall = (y: number, mo: number, d: number, h: number, mi: number) => ({
  year: y,
  month: mo,
  day: d,
  hour: h,
  minute: mi,
});

describe("zoneDueInstant", () => {
  it("is the instant the zone's clock shows the time (fixed offsets, half hours)", () => {
    const w = wall(2026, 3, 10, 8, 0);
    expect(zoneDueInstant(w, "UTC").toISOString()).toBe("2026-03-10T08:00:00.000Z");
    expect(zoneDueInstant(w, "Asia/Karachi").toISOString()).toBe("2026-03-10T03:00:00.000Z");
    expect(zoneDueInstant(w, "Asia/Kolkata").toISOString()).toBe("2026-03-10T02:30:00.000Z");
    expect(zoneDueInstant(w, "Pacific/Kiritimati").toISOString()).toBe("2026-03-09T18:00:00.000Z");
  });

  it("handles a wall clock just after local midnight", () => {
    // 00:15 in Karachi (UTC+5) is 19:15 UTC the previous day.
    expect(zoneDueInstant(wall(2026, 3, 10, 0, 15), "Asia/Karachi").toISOString()).toBe(
      "2026-03-09T19:15:00.000Z",
    );
  });

  it("spring forward: a time that doesn't exist is due at the transition, not skipped", () => {
    // Berlin 2026-03-29: 02:00 CET → 03:00 CEST at 01:00Z; 02:30 never happens.
    expect(zoneDueInstant(wall(2026, 3, 29, 2, 30), "Europe/Berlin").toISOString()).toBe(
      "2026-03-29T01:00:00.000Z",
    );
    // New York 2026-03-08: 02:00 EST → 03:00 EDT at 07:00Z.
    expect(zoneDueInstant(wall(2026, 3, 8, 2, 30), "America/New_York").toISOString()).toBe(
      "2026-03-08T07:00:00.000Z",
    );
  });

  it("fall back: a time that occurs twice is due once, at the first occurrence", () => {
    // Berlin 2026-10-25: 02:30 CEST (00:30Z) then 02:30 CET (01:30Z).
    expect(zoneDueInstant(wall(2026, 10, 25, 2, 30), "Europe/Berlin").toISOString()).toBe(
      "2026-10-25T00:30:00.000Z",
    );
    // New York 2026-11-01: 01:30 EDT (05:30Z) then 01:30 EST (06:30Z).
    expect(zoneDueInstant(wall(2026, 11, 1, 1, 30), "America/New_York").toISOString()).toBe(
      "2026-11-01T05:30:00.000Z",
    );
  });

  it("treats a zone this runtime doesn't know as UTC instead of throwing", () => {
    expect(isKnownTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(effectiveTimeZone("Mars/Olympus_Mons")).toBe("UTC");
    expect(effectiveTimeZone(null)).toBe("UTC");
    expect(zoneDueInstant(wall(2026, 3, 10, 8, 0), "Mars/Olympus_Mons").toISOString()).toBe(
      "2026-03-10T08:00:00.000Z",
    );
  });
});

/** Phases minute by minute across [fromIso, toIso]; collapses runs. */
function phaseRuns(w: ReturnType<typeof wall>, zone: string, fromIso: string, toIso: string) {
  const runs: ZonePhase[] = [];
  for (let t = at(fromIso).getTime(); t <= at(toIso).getTime(); t += 60_000) {
    const phase = zonePhase(w, zone, new Date(t));
    if (runs.at(-1) !== phase) runs.push(phase);
  }
  return runs;
}

describe("zonePhase across DST transitions", () => {
  it("becomes due exactly once across a fall-back night (no second window in the repeated hour)", () => {
    expect(
      phaseRuns(
        wall(2026, 10, 25, 2, 30),
        "Europe/Berlin",
        "2026-10-24T22:00:00Z",
        "2026-10-25T05:00:00Z",
      ),
    ).toEqual(["before", "due", "closed"]);
    expect(
      phaseRuns(
        wall(2026, 11, 1, 1, 30),
        "America/New_York",
        "2026-11-01T03:00:00Z",
        "2026-11-01T09:00:00Z",
      ),
    ).toEqual(["before", "due", "closed"]);
  });

  it("becomes due exactly once across a spring-forward night (the missing time is not skipped)", () => {
    expect(
      phaseRuns(
        wall(2026, 3, 29, 2, 30),
        "Europe/Berlin",
        "2026-03-28T22:00:00Z",
        "2026-03-29T05:00:00Z",
      ),
    ).toEqual(["before", "due", "closed"]);
  });

  it("keeps a zone due for the delivery window after its time", () => {
    const w = wall(2026, 3, 10, 8, 0);
    expect(zonePhase(w, "UTC", at("2026-03-10T07:59:00Z"))).toBe("before");
    expect(zonePhase(w, "UTC", at("2026-03-10T08:00:00Z"))).toBe("due");
    expect(
      zonePhase(w, "UTC", at(`2026-03-10T0${8 + USER_LOCAL_DELIVERY_WINDOW_MINUTES / 60}:00:00Z`)),
    ).toBe("due");
    expect(zonePhase(w, "UTC", at("2026-03-10T09:00:01Z"))).toBe("closed");
  });
});

describe("userLocalBroadcastSpan", () => {
  it("opens when UTC+14 reaches the time and closes after UTC−12's window (~26 h)", () => {
    const { opensAt, closesAt } = userLocalBroadcastSpan(wall(2026, 3, 10, 8, 0));
    expect(opensAt.toISOString()).toBe("2026-03-09T18:00:00.000Z");
    expect(closesAt.toISOString()).toBe("2026-03-10T21:00:00.000Z");
  });
});

describe("isScheduleInPast", () => {
  const now = new Date("2026-12-21T12:00:00Z");

  it("rejects a fixed UTC time in the past beyond the grace period", () => {
    expect(
      isScheduleInPast(
        {
          scheduleMode: "fixed_utc",
          scheduledAt: new Date("2026-12-20T12:00:00Z"),
          scheduledWallClock: null,
        },
        now,
      ),
    ).toBe(true);
  });

  it("allows a fixed UTC time within the grace period or in the future", () => {
    const fixedAt = (iso: string) => ({
      scheduleMode: "fixed_utc",
      scheduledAt: new Date(iso),
      scheduledWallClock: null,
    });
    expect(
      isScheduleInPast(
        fixedAt(new Date(now.getTime() - (SCHEDULE_PAST_GRACE_MINUTES - 1) * 60_000).toISOString()),
        now,
      ),
    ).toBe(false);
    expect(isScheduleInPast(fixedAt("2026-12-22T09:00:00Z"), now)).toBe(false);
  });

  it("allows a user-local time still ahead in some zones, rejects one past in every zone", () => {
    // 09:00 today has passed in UTC but not yet in UTC−3…−12.
    expect(
      isScheduleInPast(
        {
          scheduleMode: "user_local",
          scheduledAt: null,
          scheduledWallClock: { year: 2026, month: 12, day: 21, hour: 9, minute: 0 },
        },
        now,
      ),
    ).toBe(false);
    expect(
      isScheduleInPast(
        {
          scheduleMode: "user_local",
          scheduledAt: null,
          scheduledWallClock: { year: 2026, month: 12, day: 19, hour: 9, minute: 0 },
        },
        now,
      ),
    ).toBe(true);
  });

  it("never flags immediate sends", () => {
    expect(
      isScheduleInPast(
        { scheduleMode: "immediate", scheduledAt: null, scheduledWallClock: null },
        now,
      ),
    ).toBe(false);
  });
});
