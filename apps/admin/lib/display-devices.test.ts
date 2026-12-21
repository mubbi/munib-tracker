import { describe, expect, it } from "vitest";
import { clientOsLabel, pushTokenKindLabel } from "./display";

describe("device labels", () => {
  it("names push channels", () => {
    expect(pushTokenKindLabel("expo")).toBe("Expo push");
    expect(pushTokenKindLabel("web")).toBe("Web Push");
    expect(pushTokenKindLabel(null)).toBe("Unknown");
    expect(pushTokenKindLabel("")).toBe("Unknown");
    expect(pushTokenKindLabel("fcm")).toBe("fcm");
  });

  it("names device OSes, with a hint for older builds", () => {
    expect(clientOsLabel("ios")).toBe("iOS");
    expect(clientOsLabel("android")).toBe("Android");
    expect(clientOsLabel("web")).toBe("Web");
    expect(clientOsLabel(null)).toBe("Unknown (older app)");
    expect(clientOsLabel(undefined)).toBe("Unknown (older app)");
    expect(clientOsLabel("tvos")).toBe("tvos");
  });
});
