import { describe, expect, it } from "vitest";
import { isLoopbackHostHeader } from "./constants";
import { isSameOriginRequest } from "./csrf";

const post = (headers: Record<string, string>, url = "https://admin.example.com/api/x") =>
  new Request(url, { method: "POST", headers });

describe("CSRF / host edge cases", () => {
  it("ignores a malformed ADMIN_URL instead of throwing or widening the allowlist", () => {
    const request = post({ origin: "https://admin.example.com" });
    expect(isSameOriginRequest(request, "not a url")).toBe(true);
    expect(isSameOriginRequest(post({ origin: "https://evil.example" }), "not a url")).toBe(false);
    expect(isSameOriginRequest(post({ origin: "https://evil.example" }), "   ")).toBe(false);
  });

  it("matches a configured ADMIN_URL by origin only (path and trailing slash ignored)", () => {
    const request = post({ origin: "https://console.example.com" }, "http://10.0.0.5:3002/api/x");
    expect(isSameOriginRequest(request, " https://console.example.com/some/path/ ")).toBe(true);
    // Same host on another port or scheme is a different origin.
    const other = post({ origin: "https://console.example.com:8443" }, "http://10.0.0.5:3002/x");
    expect(isSameOriginRequest(other, "https://console.example.com")).toBe(false);
  });

  it("treats an unparsable Host header as not loopback", () => {
    expect(isLoopbackHostHeader("local host")).toBe(false);
    expect(isLoopbackHostHeader("[::1")).toBe(false);
    expect(isLoopbackHostHeader("  ,localhost")).toBe(false);
  });
});
