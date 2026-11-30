import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  displayDeviceId,
  displayStoredDeviceId,
  hashDeviceId,
  isDeviceIdHash,
  shortDeviceIdHash,
} from "./device-id";

describe("device id hashing (matches the API's users.deviceIdHash)", () => {
  it("is sha256 hex of the trimmed UTF-8 id", () => {
    const expected = createHash("sha256").update("device-ünï-123", "utf8").digest("hex");
    expect(hashDeviceId("  device-ünï-123 ")).toBe(expected);
    expect(isDeviceIdHash(expected)).toBe(true);
    expect(isDeviceIdHash(expected.toUpperCase())).toBe(true);
    expect(isDeviceIdHash("device-123")).toBe(false);
  });

  it("shows only the truncated hash for a user", () => {
    const hash = hashDeviceId("abc");
    expect(displayDeviceId({ deviceIdHash: hash })).toBe(`sha256:${hash.slice(0, 12)}…`);
    expect(displayDeviceId({ deviceIdHash: null })).toBe("—");
    expect(shortDeviceIdHash(undefined)).toBeNull();
  });
});

describe("displayStoredDeviceId", () => {
  it("truncates stored hashes and never shows a plaintext device id", () => {
    const hash = hashDeviceId("abc");
    expect(displayStoredDeviceId(hash)).toBe(`sha256:${hash.slice(0, 12)}…`);
    expect(displayStoredDeviceId("legacy-device")).toBe("—");
    expect(displayStoredDeviceId(null)).toBe("—");
  });
});
