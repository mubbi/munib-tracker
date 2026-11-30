import { describe, expect, it } from "vitest";

import type { HijriAdjustment as PreferencesHijriAdjustment } from "../types/preferences";
import {
  type HijriAdjustment,
  isHijriAdjustment,
  isHijriMonthKey,
  isHijriOffsetDays,
  isIsoCalendarDate,
  isIsoDateTime,
  MAX_HIJRI_MONTH_CORRECTIONS,
  sanitizeHijriAdjustment,
} from "./hijri-adjustment";

const UPDATED_AT = "2026-11-23T10:00:00.000Z";

describe.concurrent("hijri adjustment validators", () => {
  it("accepts only whole offsets in −2…+2", () => {
    for (const value of [-2, -1, 0, 1, 2]) expect(isHijriOffsetDays(value)).toBe(true);
    for (const value of [-3, 3, 0.5, "1", null]) expect(isHijriOffsetDays(value)).toBe(false);
  });

  it("validates month keys and ISO calendar dates", () => {
    expect(isHijriMonthKey("1445-09")).toBe(true);
    expect(isHijriMonthKey("1445-13")).toBe(false);
    expect(isHijriMonthKey("1445-9")).toBe(false);
    expect(isIsoCalendarDate("2024-03-12")).toBe(true);
    expect(isIsoCalendarDate("2024-02-30")).toBe(false);
    expect(isIsoCalendarDate("2024-3-12")).toBe(false);
  });

  it("keeps a valid adjustment and drops only the invalid corrections", () => {
    const clean = sanitizeHijriAdjustment({
      offsetDays: 1,
      monthStarts: { "1445-09": "2024-03-12", "1445-13": "2024-03-12", "1445-10": "nope" },
      basis: "sighting:31,74",
      basisPlace: "Lahore",
      updatedAt: UPDATED_AT,
      extra: "ignored",
    });
    expect(clean).toEqual({
      offsetDays: 1,
      monthStarts: { "1445-09": "2024-03-12" },
      basis: "sighting:31,74",
      basisPlace: "Lahore",
      updatedAt: UPDATED_AT,
    });
  });

  it("rejects malformed blobs", () => {
    expect(sanitizeHijriAdjustment(null)).toBeUndefined();
    expect(sanitizeHijriAdjustment([])).toBeUndefined();
    expect(sanitizeHijriAdjustment({ offsetDays: 5, updatedAt: UPDATED_AT })).toBeUndefined();
    expect(sanitizeHijriAdjustment({ offsetDays: 0 })).toBeUndefined();
    expect(isHijriAdjustment({ offsetDays: 0, updatedAt: UPDATED_AT })).toBe(true);
  });
  it("keeps the latest month corrections in chronological order, capped", () => {
    const monthStarts: Record<string, string> = {
      "1448-09": "2027-02-08",
      "1447-12": "2026-05-18",
      "1448-01": "2026-06-16",
    };
    const sorted = sanitizeHijriAdjustment({ offsetDays: 0, updatedAt: UPDATED_AT, monthStarts });
    expect(Object.keys(sorted?.monthStarts ?? {})).toEqual(["1447-12", "1448-01", "1448-09"]);

    const many: Record<string, string> = {};
    for (let i = 0; i < MAX_HIJRI_MONTH_CORRECTIONS + 5; i += 1) {
      many[`${1300 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`] = "2026-01-01";
    }
    const capped = sanitizeHijriAdjustment({
      offsetDays: 1,
      updatedAt: UPDATED_AT,
      monthStarts: many,
    });
    const keys = Object.keys(capped?.monthStarts ?? {});
    expect(keys).toHaveLength(MAX_HIJRI_MONTH_CORRECTIONS);
    // The oldest five are the ones dropped.
    expect(keys[0]).toBe("1300-06");
  });

  it("rejects a missing or unparseable updatedAt and drops an all-invalid month map", () => {
    expect(sanitizeHijriAdjustment({ offsetDays: 0 })).toBeUndefined();
    expect(sanitizeHijriAdjustment({ offsetDays: 0, updatedAt: "soon" })).toBeUndefined();
    const dropped = sanitizeHijriAdjustment({
      offsetDays: 0,
      updatedAt: UPDATED_AT,
      monthStarts: { nope: "2026-01-01", "1448-01": "not-a-date" },
    });
    expect(dropped).toEqual({ offsetDays: 0, updatedAt: UPDATED_AT });
  });

  // PKG-18
  it("rejects Hijri year 0 month keys", () => {
    expect(isHijriMonthKey("0-01")).toBe(false);
    expect(isHijriMonthKey("0000-12")).toBe(false);
    expect(isHijriMonthKey("1-01")).toBe(true);
    expect(isHijriMonthKey("9999-12")).toBe(true);
  });

  it("accepts real dates in years 0001–0099 (Date.UTC maps them onto 19xx)", () => {
    expect(isIsoCalendarDate("0050-01-01")).toBe(true);
    expect(isIsoCalendarDate("0001-02-28")).toBe(true);
    expect(isIsoCalendarDate("0050-02-29")).toBe(false);
    expect(isIsoCalendarDate("0000-01-01")).toBe(false);
  });

  it("requires an ISO date-time for updatedAt (Date.parse accepted bare numbers)", () => {
    for (const updatedAt of ["1", "2026", "2026-11-23", "Nov 23 2026", "2026-11-23T25:00:00Z"]) {
      expect(sanitizeHijriAdjustment({ offsetDays: 0, updatedAt })).toBeUndefined();
    }
    for (const updatedAt of [UPDATED_AT, "2026-11-23T10:00:00Z", "2026-11-23T15:00:00+05:00"]) {
      expect(isIsoDateTime(updatedAt)).toBe(true);
      expect(sanitizeHijriAdjustment({ offsetDays: 0, updatedAt })?.updatedAt).toBe(updatedAt);
    }
  });
});

// PKG-15: the type is declared once (here) and re-exported by `types/preferences`.
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const sameHijriAdjustment: Equal<HijriAdjustment, PreferencesHijriAdjustment> = true;
void sameHijriAdjustment;
