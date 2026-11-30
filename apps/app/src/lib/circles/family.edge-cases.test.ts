import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";

import {
  isCircleManager,
  isFardStatusValue,
  rewardProgress,
  signalWindow,
  toggleFard,
} from "./family";

describe("isFardStatusValue", () => {
  it.each([
    ["null", null],
    ["a number", 5],
    ["a string", "fajr"],
    ["a partial object", { fajr: true }],
  ])("rejects %s", (_label, value) => {
    expect(isFardStatusValue(value)).toBe(false);
  });

  it("accepts five booleans", () => {
    expect(
      isFardStatusValue({ fajr: true, dhuhr: false, asr: false, maghrib: true, isha: false }),
    ).toBe(true);
  });
});

describe("signalWindow", () => {
  it("covers the last 7 days by default", () => {
    expect(signalWindow("2026-11-24")).toEqual({ from: "2026-11-18", to: "2026-11-24" });
  });

  it("is capped by the server read limit", () => {
    const { from } = signalWindow("2026-11-24", 10_000);
    const days =
      (Date.parse("2026-11-24T00:00:00Z") - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    expect(days).toBe(CIRCLE_LIMITS.signalReadMaxDays);
  });
});

describe("rewardProgress", () => {
  it("starts at zero when the child has no signals yet", () => {
    expect(rewardProgress(undefined, 7)).toEqual({
      done: 0,
      target: 7,
      ratio: 0,
      reached: false,
    });
  });
});

describe("isCircleManager", () => {
  it.each([
    ["family", "owner", true],
    ["family", "parent", true],
    ["family", "member", false],
    ["khatm_group", "admin", true],
    ["khatm_group", "member", false],
  ] as const)("%s %s → %p", (type, role, expected) => {
    expect(isCircleManager(type, role)).toBe(expected);
  });
});

describe("toggleFard", () => {
  it("flips one prayer and leaves the rest", () => {
    const before = { fajr: false, dhuhr: true, asr: false, maghrib: false, isha: false };
    expect(toggleFard(before, "fajr")).toEqual({ ...before, fajr: true });
    expect(toggleFard(before, "dhuhr")).toEqual({ ...before, dhuhr: false });
    expect(before.fajr).toBe(false);
  });
});
