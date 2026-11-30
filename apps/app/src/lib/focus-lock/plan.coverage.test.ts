import {
  focusInstant as at,
  makeFocusDay as day,
  makeFocusPrefs as prefs,
} from "@/test-support/focus-lock";

import { focusSkipReason, nextWindowAfter, planFocusWindows, testWindow } from "./plan";

const THU = "2026-11-26";
const MIDNIGHT_THU = at(THU, "00:00");

describe("focusSkipReason edges", () => {
  it("reports a disabled focus lock as disabled for every prayer", () => {
    expect(
      focusSkipReason("asr", { date: THU, weekday: 4 }, { prefs: prefs({ enabled: false }) }),
    ).toBe("disabled");
  });
});

describe("planFocusWindows edges", () => {
  it("treats a non-finite start offset as 0 (starts at the adhan)", () => {
    const [first] = planFocusWindows({
      prefs: prefs({ prayers: ["asr"], start: { anchor: "adhan", offsetMin: Number.NaN } }),
      days: [day(THU, 4)],
      now: MIDNIGHT_THU,
    });
    expect(first?.start).toEqual(at(THU, "15:45"));
  });

  it("drops a window with no length", () => {
    expect(
      planFocusWindows({
        prefs: prefs({ prayers: ["asr"], durationMin: 0 }),
        days: [day(THU, 4)],
        now: MIDNIGHT_THU,
      }),
    ).toEqual([]);
  });

  it("flags a window anchored on an estimated (polar) adhan", () => {
    const [asr] = planFocusWindows({
      prefs: prefs({ prayers: ["asr"] }),
      days: [{ ...day(THU, 4), estimated: { asr: true } }],
      now: MIDNIGHT_THU,
    });
    expect(asr?.estimated).toBe(true);
  });

  it("keeps the estimated flag when only the later of two merged windows is estimated", () => {
    const windows = planFocusWindows({
      prefs: prefs({ prayers: ["maghrib", "isha"] }),
      days: [{ ...day(THU, 4, { isha: "19:05" }), estimated: { isha: true } }],
      now: MIDNIGHT_THU,
    });
    expect(windows).toHaveLength(1);
    expect(windows[0]?.id).toBe(`${THU}:maghrib+isha`);
    expect(windows[0]?.estimated).toBe(true);
  });
});

describe("nextWindowAfter", () => {
  it("returns null once every window has started", () => {
    const w = testWindow(at(THU, "12:00"));
    expect(nextWindowAfter([w], at(THU, "12:00"))).toBeNull();
  });
});
