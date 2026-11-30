import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { decodeSyncPullCursor, encodeSyncPullCursor } from "./sync-pull-cursor";

const cursor = {
  t: Date.parse("2026-06-01T07:00:00.123Z"),
  i: "3f0e9c1a-6b1d-4c57-9a55-0d6f2b7a9e10",
  s: "2026-06-01T07:00:01.000Z",
};

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("sync pull cursor", () => {
  it("round-trips, with and without the reset cut-off", () => {
    expect(decodeSyncPullCursor(encodeSyncPullCursor(cursor))).toEqual(cursor);
    const withReset = { ...cursor, r: Date.parse("2026-05-01T00:00:00.000Z") };
    expect(decodeSyncPullCursor(encodeSyncPullCursor(withReset))).toEqual(withReset);
  });

  it("is URL-safe", () => {
    expect(encodeSyncPullCursor(cursor)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ["not base64 JSON", "not-a-cursor"],
    ["an array", encode([1, 2])],
    ["a missing id", encode({ t: cursor.t, s: cursor.s })],
    ["an id that is not a uuid", encode({ ...cursor, i: "1 OR 1=1" })],
    ["a non-numeric position", encode({ ...cursor, t: "2026-06-01" })],
    ["a position outside the Date range", encode({ ...cursor, t: 9e15 })],
    ["an unparseable server time", encode({ ...cursor, s: "soon" })],
    ["a non-numeric reset cut-off", encode({ ...cursor, r: "x" })],
  ])("rejects %s", (_label, value) => {
    expect(() => decodeSyncPullCursor(value)).toThrow(BadRequestException);
  });

  it.each([
    ["JSON null", encode(null)],
    ["a bare number", encode(42)],
    ["a bare string", encode("cursor")],
    ["a fractional position", encode({ ...cursor, t: 1.5 })],
    ["a position below the Date range", encode({ ...cursor, t: -9e15 })],
    ["a fractional reset cut-off", encode({ ...cursor, r: 0.5 })],
    ["a reset cut-off outside the Date range", encode({ ...cursor, r: 9e15 })],
    ["a null reset cut-off", encode({ ...cursor, r: null })],
    ["a numeric server time", encode({ ...cursor, s: 1_780_000_000_000 })],
    ["an empty value", ""],
  ])("rejects %s with the generic 400 message", (_label, value) => {
    expect(() => decodeSyncPullCursor(value)).toThrow("Invalid sync cursor");
  });

  it("accepts the edges of the Date range and normalizes the server time to ISO", () => {
    const decoded = decodeSyncPullCursor(
      encode({ t: 8.64e15, i: cursor.i.toUpperCase(), s: "2026-06-01T07:00:01Z", r: -8.64e15 }),
    );
    expect(decoded).toEqual({
      t: 8.64e15,
      i: cursor.i.toUpperCase(),
      s: "2026-06-01T07:00:01.000Z",
      r: -8.64e15,
    });
  });

  it("drops unknown fields instead of echoing them into the next cursor", () => {
    const decoded = decodeSyncPullCursor(encode({ ...cursor, userId: "someone-else", extra: 1 }));
    expect(decoded).toEqual(cursor);
    expect(Object.keys(decoded).sort()).toEqual(["i", "s", "t"]);
  });
});
