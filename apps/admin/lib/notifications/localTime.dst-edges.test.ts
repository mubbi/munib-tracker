import { afterEach, describe, expect, it, vi } from "vitest";
import { type ZonePhase, zoneDueInstant, zonePhase } from "./localTime";

const wall = (y: number, mo: number, d: number, h: number, mi: number) => ({
  year: y,
  month: mo,
  day: d,
  hour: h,
  minute: mi,
});

const iso = (w: ReturnType<typeof wall>, zone: string) => zoneDueInstant(w, zone).toISOString();

/** Phases minute by minute across [fromIso, toIso]; collapses runs. */
function phaseRuns(w: ReturnType<typeof wall>, zone: string, fromIso: string, toIso: string) {
  const runs: ZonePhase[] = [];
  for (let t = Date.parse(fromIso); t <= Date.parse(toIso); t += 60_000) {
    const phase = zonePhase(w, zone, new Date(t));
    if (runs.at(-1) !== phase) runs.push(phase);
  }
  return runs;
}

describe("zoneDueInstant — transitions that are not one hour", () => {
  it("Lord Howe fall-back (30 min): a time in the repeated half hour is due at its first occurrence", () => {
    // 2026-04-05 02:00 LHDT (+11) → 01:30 LHST (+10:30) at 15:00Z on the 4th;
    // 01:45 happens at 14:45Z and again at 15:15Z.
    expect(iso(wall(2026, 4, 5, 1, 45), "Australia/Lord_Howe")).toBe("2026-04-04T14:45:00.000Z");
    // 01:30 is the exact start of the repeat: first shown at 14:30Z (+11).
    expect(iso(wall(2026, 4, 5, 1, 30), "Australia/Lord_Howe")).toBe("2026-04-04T14:30:00.000Z");
    // Just past the repeated span: only one instant shows 02:00 (+10:30).
    expect(iso(wall(2026, 4, 5, 2, 0), "Australia/Lord_Howe")).toBe("2026-04-04T15:30:00.000Z");
  });

  it("Lord Howe spring-forward (30 min): a missing time is due at the transition", () => {
    // 2026-10-04 02:00 LHST (+10:30) → 02:30 LHDT (+11) at 15:30Z on the 3rd.
    expect(iso(wall(2026, 10, 4, 2, 15), "Australia/Lord_Howe")).toBe("2026-10-03T15:30:00.000Z");
  });

  it("Troll fall-back (2 h): every time in the repeated two hours is due at its first occurrence", () => {
    // 2026-10-25 03:00 +02 → 01:00 +00 at 01:00Z; 01:00–02:59 local happens twice.
    expect(iso(wall(2026, 10, 25, 1, 30), "Antarctica/Troll")).toBe("2026-10-24T23:30:00.000Z");
    expect(iso(wall(2026, 10, 25, 2, 30), "Antarctica/Troll")).toBe("2026-10-25T00:30:00.000Z");
    expect(iso(wall(2026, 10, 25, 2, 59), "Antarctica/Troll")).toBe("2026-10-25T00:59:00.000Z");
  });

  it("Troll fall-back (2 h): the zone is due exactly once across the whole night", () => {
    expect(
      phaseRuns(
        wall(2026, 10, 25, 1, 30),
        "Antarctica/Troll",
        "2026-10-24T20:00:00Z",
        "2026-10-25T06:00:00Z",
      ),
    ).toEqual(["before", "due", "closed"]);
  });

  it("Troll spring-forward (2 h): any time inside the two-hour gap is due at the transition", () => {
    // 2026-03-29 01:00 +00 → 03:00 +02 at 01:00Z.
    expect(iso(wall(2026, 3, 29, 1, 0), "Antarctica/Troll")).toBe("2026-03-29T01:00:00.000Z");
    expect(iso(wall(2026, 3, 29, 2, 59), "Antarctica/Troll")).toBe("2026-03-29T01:00:00.000Z");
    // 03:00 exists (the first minute after the gap).
    expect(iso(wall(2026, 3, 29, 3, 0), "Antarctica/Troll")).toBe("2026-03-29T01:00:00.000Z");
  });

  it("a skipped calendar day (Samoa, 2011-12-30) is due when the clock jumps past it", () => {
    // 2011-12-29 23:59 −10 → 2011-12-31 00:00 +14 at 10:00Z on the 30th.
    expect(iso(wall(2011, 12, 30, 12, 0), "Pacific/Apia")).toBe("2011-12-30T10:00:00.000Z");
    expect(iso(wall(2011, 12, 31, 0, 0), "Pacific/Apia")).toBe("2011-12-30T10:00:00.000Z");
  });
});

/**
 * A stand-in `Intl.DateTimeFormat` that formats with a scripted UTC offset per
 * instant. The formatter cache is module-level, so each test re-imports
 * `localTime` after stubbing.
 */
function stubIntl(offsetAt: (epochMinute: number) => number, knownZones: string[]) {
  class FakeDateTimeFormat {
    constructor(_locale: string, options: Intl.DateTimeFormatOptions) {
      if (!knownZones.includes(options.timeZone ?? "")) {
        throw new RangeError(`Invalid time zone specified: ${options.timeZone}`);
      }
    }
    formatToParts(date: Date): Intl.DateTimeFormatPart[] {
      const minute = date.getTime() / 60_000;
      const local = new Date((minute + offsetAt(minute)) * 60_000);
      const pad = (n: number) => String(n).padStart(2, "0");
      return [
        { type: "month", value: pad(local.getUTCMonth() + 1) },
        { type: "day", value: pad(local.getUTCDate()) },
        { type: "year", value: String(local.getUTCFullYear()) },
        { type: "hour", value: pad(local.getUTCHours()) },
        { type: "minute", value: pad(local.getUTCMinutes()) },
      ];
    }
  }
  vi.stubGlobal("Intl", { ...Intl, DateTimeFormat: FakeDateTimeFormat });
}

describe("zoneDueInstant with unusual runtime zone data", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("reads the wall clock as UTC when the runtime knows no zone at all (not even UTC)", async () => {
    stubIntl(() => 0, []);
    vi.resetModules();
    const fresh = await import("./localTime");
    expect(fresh.isKnownTimeZone("UTC")).toBe(false);
    expect(fresh.zoneDueInstant(wall(2026, 3, 10, 8, 0), "Asia/Karachi").toISOString()).toBe(
      "2026-03-10T08:00:00.000Z",
    );
  });

  it("returns the latest candidate instead of searching when the zone data is inconsistent", async () => {
    // Wall clock 08:00 → target minute T. Offsets sampled at T−14 h / T / T+14 h are
    // 0 / +60 / +60, so the candidates are T−60 and T. Neither shows 08:00 (T−60
    // reads as T+40 because of a one-off +100 offset), and the earlier candidate is
    // already past the target, so there is no bracket to binary-search.
    const T = Date.UTC(2026, 2, 10, 8, 0) / 60_000;
    stubIntl(
      (minute) => {
        if (minute === T - 60) return 100;
        return minute >= T ? 60 : 0;
      },
      ["Test/Inconsistent", "UTC"],
    );
    vi.resetModules();
    const fresh = await import("./localTime");
    expect(fresh.zoneDueInstant(wall(2026, 3, 10, 8, 0), "Test/Inconsistent").toISOString()).toBe(
      "2026-03-10T08:00:00.000Z",
    );
  });
});
