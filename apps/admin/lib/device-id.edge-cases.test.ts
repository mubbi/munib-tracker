import { describe, expect, it } from "vitest";
import { displayStoredDeviceId, hashDeviceId, isDeviceIdHash } from "./device-id";

describe("device id edge cases", () => {
  it("shows an upper-case stored hash in the canonical lower-case short form", () => {
    const hash = hashDeviceId("abc");
    expect(displayStoredDeviceId(hash.toUpperCase())).toBe(`sha256:${hash.slice(0, 12)}…`);
  });

  it("treats a pasted hash with surrounding space as a hash, but not 63/65 hex chars", () => {
    const hash = hashDeviceId("abc");
    expect(isDeviceIdHash(`  ${hash}\n`)).toBe(true);
    expect(isDeviceIdHash(hash.slice(1))).toBe(false);
    expect(isDeviceIdHash(`${hash}0`)).toBe(false);
    expect(isDeviceIdHash("")).toBe(false);
  });

  it("hashes ids that differ only by surrounding whitespace identically", () => {
    expect(hashDeviceId("device-1")).toBe(hashDeviceId("\tdevice-1  "));
    expect(hashDeviceId("device-1")).not.toBe(hashDeviceId("Device-1"));
  });

  it("shows an empty stored value as a dash", () => {
    expect(displayStoredDeviceId("")).toBe("—");
    expect(displayStoredDeviceId(undefined)).toBe("—");
  });

  it("falls back to a dash if the canonical form comes out empty (defensive guard)", () => {
    // Unreachable for a real string (a 64-hex value never lower-cases to "");
    // a string-like driver value that does still never renders a blank cell.
    const stringLike = {
      trim: () => hashDeviceId("abc"),
      toLowerCase: () => "",
    } as unknown as string;
    expect(displayStoredDeviceId(stringLike)).toBe("—");
  });
});
