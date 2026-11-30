import { describe, expect, it } from "vitest";
import {
  checkTypedConfirmation,
  LARGE_BROADCAST_THRESHOLD_DEFAULT,
  largeBroadcastTolerance,
  parseTypedAudience,
  requiresTypedConfirmation,
  typedConfirmationMatches,
} from "./broadcastSafeguards";

describe("large-broadcast typed confirmation (ADM-17)", () => {
  it("is required strictly above the threshold (default 1,000)", () => {
    expect(LARGE_BROADCAST_THRESHOLD_DEFAULT).toBe(1000);
    expect(requiresTypedConfirmation(1000, 1000)).toBe(false);
    expect(requiresTypedConfirmation(1001, 1000)).toBe(true);
  });

  it("accepts the typed number in common formats; Confirm needs the exact previewed count", () => {
    expect(parseTypedAudience("12,345")).toBe(12345);
    expect(parseTypedAudience(" 12 345 ")).toBe(12345);
    expect(parseTypedAudience("12345 users")).toBeNull();
    expect(parseTypedAudience("")).toBeNull();
    expect(typedConfirmationMatches("12,345", 12345)).toBe(true);
    expect(typedConfirmationMatches("12,344", 12345)).toBe(false);
  });

  it("server-side: tolerates small audience drift (max 10 users or 2 %), rejects beyond it", () => {
    expect(largeBroadcastTolerance(1500)).toBe(30);
    expect(largeBroadcastTolerance(200)).toBe(10);
    expect(
      checkTypedConfirmation({ serverCount: 1500, typed: 1480, threshold: 1000 }),
    ).toMatchObject({ required: true, ok: true });
    expect(
      checkTypedConfirmation({ serverCount: 1500, typed: 1400, threshold: 1000 }),
    ).toMatchObject({ required: true, ok: false, typed: 1400 });
  });

  it("server-side: rejects a large send with no typed number, ignores small sends", () => {
    expect(
      checkTypedConfirmation({ serverCount: 5000, typed: undefined, threshold: 1000 }),
    ).toMatchObject({ required: true, ok: false, typed: null });
    expect(checkTypedConfirmation({ serverCount: 999, typed: undefined, threshold: 1000 })).toEqual(
      {
        required: false,
      },
    );
    // A preview below the threshold that grew past it at send time still needs the number.
    expect(
      checkTypedConfirmation({ serverCount: 1001, typed: undefined, threshold: 1000 }),
    ).toMatchObject({ required: true, ok: false });
  });
});
