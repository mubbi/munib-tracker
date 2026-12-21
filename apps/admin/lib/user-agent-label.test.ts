import { describe, expect, it } from "vitest";
import { userAgentLabel } from "./user-agent-label";

describe("userAgentLabel", () => {
  it.each([
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Chrome on macOS",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "Edge on Windows",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "Safari on iOS",
    ],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Linux"],
  ])("labels %s", (ua, label) => {
    expect(userAgentLabel(ua)).toBe(label);
  });

  it("falls back to a truncated raw string, or a dash when missing", () => {
    expect(userAgentLabel("curl/8.4.0")).toBe("curl/8.4.0");
    expect(userAgentLabel(`x${"y".repeat(60)}`)).toHaveLength(41);
    expect(userAgentLabel("  ")).toBe("—");
    expect(userAgentLabel(null)).toBe("—");
  });
});
