import { describe, expect, it } from "vitest";
import {
  checkTypedConfirmation,
  largeBroadcastTolerance,
  parseTypedAudience,
  typedConfirmationMatches,
} from "./broadcastSafeguards";

describe("large-broadcast tolerance boundaries", () => {
  it("is max(10, ceil(2 %)) and never negative", () => {
    expect(largeBroadcastTolerance(0)).toBe(10);
    expect(largeBroadcastTolerance(-500)).toBe(10);
    expect(largeBroadcastTolerance(500)).toBe(10);
    expect(largeBroadcastTolerance(501)).toBe(11); // ceil(10.02)
    expect(largeBroadcastTolerance(1001)).toBe(21); // ceil(20.02)
    expect(largeBroadcastTolerance(100_000)).toBe(2000);
  });

  it("accepts drift of exactly the tolerance in either direction and rejects one more", () => {
    const check = (typed: number) =>
      checkTypedConfirmation({ serverCount: 1500, typed, threshold: 1000 });
    expect(check(1530)).toEqual({ required: true, ok: true, typed: 1530, tolerance: 30 });
    expect(check(1470)).toMatchObject({ ok: true });
    expect(check(1531)).toEqual({ required: true, ok: false, typed: 1531, tolerance: 30 });
    expect(check(1469)).toMatchObject({ ok: false, typed: 1469 });
  });

  it("rejects a typed value that is not a safe integer", () => {
    for (const typed of [Number.NaN, 1500.5, Number.POSITIVE_INFINITY, 2 ** 53, null]) {
      expect(checkTypedConfirmation({ serverCount: 1500, typed, threshold: 1000 })).toEqual({
        required: true,
        ok: false,
        typed: null,
        tolerance: 30,
      });
    }
  });

  it("uses the server's count against the threshold, whatever was typed", () => {
    expect(checkTypedConfirmation({ serverCount: 1000, typed: 5, threshold: 1000 })).toEqual({
      required: false,
    });
    expect(checkTypedConfirmation({ serverCount: 11, typed: 1, threshold: 10 })).toMatchObject({
      required: true,
      ok: true,
      tolerance: 10,
    });
  });
});

describe("parsing the typed audience", () => {
  it("accepts common digit separators", () => {
    expect(parseTypedAudience("12.345")).toBe(12345);
    expect(parseTypedAudience("12'345")).toBe(12345);
    expect(parseTypedAudience("12_345")).toBe(12345);
    expect(parseTypedAudience("\t1,000,000\n")).toBe(1_000_000);
  });

  it("rejects signs, exponents, non-ASCII digits and more than nine digits", () => {
    expect(parseTypedAudience("-1500")).toBeNull();
    expect(parseTypedAudience("+1500")).toBeNull();
    expect(parseTypedAudience("1e3")).toBeNull();
    expect(parseTypedAudience("١٥٠٠")).toBeNull(); // Arabic-Indic 1500
    expect(parseTypedAudience("1234567890")).toBeNull();
    expect(parseTypedAudience("123456789")).toBe(123456789);
    expect(parseTypedAudience(" , ")).toBeNull();
  });

  it("matches only the exact previewed count (no tolerance on the client)", () => {
    expect(typedConfirmationMatches("1,500", 1500)).toBe(true);
    expect(typedConfirmationMatches("1,501", 1500)).toBe(false);
    expect(typedConfirmationMatches("", 0)).toBe(false);
  });
});
