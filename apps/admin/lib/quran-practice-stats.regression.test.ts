import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { summarizeSessions } from "./quran-practice-stats";

/** Synced rows store `{ value }` as text. */
function blob(endedAt: string) {
  return JSON.stringify({
    value: {
      schemaVersion: 1,
      items: [
        {
          id: "s1",
          mode: "check",
          surah: 1,
          ayahStart: 1,
          ayahEnd: 7,
          endedAt,
          durationMs: 60_000,
          engine: "none",
        },
      ],
    },
  });
}

/**
 * Regression: the 14-day series assumed every day is 24 hours. On a DST
 * fall-back day (25 h) a session after 23:00 got day index 14 and was dropped
 * from `dailyLast14`; around spring-forward the window started an hour early
 * and counted a session from the day before it.
 */
describe("dailyLast14 across DST changes (America/New_York)", () => {
  const previousTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(() => {
    if (previousTz === undefined) delete process.env.TZ;
    else process.env.TZ = previousTz;
  });

  it("puts a late session on the fall-back day in today's bucket", () => {
    // 2026-11-01 is 25 hours long in New York (EDT → EST at 02:00).
    const now = new Date("2026-11-02T04:30:00Z"); // 23:30 EST on Nov 1
    const stats = summarizeSessions([blob("2026-11-02T04:20:00Z")], now); // 23:20 EST
    expect(stats.last7Days).toBe(1);
    expect(stats.dailyLast14[13]).toBe(1);
    expect(stats.dailyLast14.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it("starts the window at local midnight 13 days back when a spring-forward day is inside it", () => {
    // 2026-03-08 is 23 hours long (EST → EDT). Window: Mar 7 00:00 EST → Mar 20.
    const now = new Date("2026-03-20T16:00:00Z"); // 12:00 EDT
    const before = blob("2026-03-07T04:30:00Z"); // 23:30 EST on Mar 6 → outside
    const first = blob("2026-03-07T05:30:00Z"); // 00:30 EST on Mar 7 → day 0
    const stats = summarizeSessions([before, first], now);
    expect(stats.dailyLast14[0]).toBe(1);
    expect(stats.dailyLast14.reduce((a, b) => a + b, 0)).toBe(1);
  });
});
