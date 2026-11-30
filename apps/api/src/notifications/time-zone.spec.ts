import { describe, expect, it } from "vitest";
import { normalizeIanaTimeZone } from "./time-zone";

describe("normalizeIanaTimeZone", () => {
  it.each([
    ["Asia/Karachi", "Asia/Karachi"],
    ["  Europe/London ", "Europe/London"],
    ["Etc/GMT+5", "Etc/GMT+5"],
    ["UTC", "UTC"],
  ])("keeps the valid zone %j", (input, expected) => {
    expect(normalizeIanaTimeZone(input)).toBe(expected);
  });

  it.each([
    ["Asia/Kolkata"],
    ["Europe/Kyiv"],
    ["Asia/Ho_Chi_Minh"],
    ["America/Argentina/Buenos_Aires"],
  ])("keeps the modern name %s instead of ICU's legacy alias", (zone) => {
    expect(normalizeIanaTimeZone(zone)).toBe(zone);
  });

  it("canonicalizes case through the runtime's zone data", () => {
    expect(normalizeIanaTimeZone("asia/karachi")).toBe("Asia/Karachi");
  });

  it.each([
    ["an unknown zone", "Mars/Olympus_Mons"],
    ["garbage", "not a zone!"],
    ["a script injection", "<script>alert(1)</script>"],
    ["an empty string", "   "],
    ["an over-long value", `Asia/${"x".repeat(80)}`],
    ["an offset string", "+05:00"],
    ["a number", 5],
    ["an object", { tz: "Asia/Karachi" }],
    ["null", null],
    ["missing", undefined],
  ])("maps %s to null", (_label, input) => {
    expect(normalizeIanaTimeZone(input)).toBeNull();
  });
});
