import { describe, expect, it } from "vitest";
import { clientIpFromHeaders } from "./client-ip";

const h = (values: Record<string, string>) => new Headers(values);

describe("clientIpFromHeaders", () => {
  it("on Vercel trusts only the platform headers, never the client's X-Forwarded-For", () => {
    expect(
      clientIpFromHeaders(
        h({ "x-forwarded-for": "6.6.6.6, 203.0.113.9", "x-vercel-forwarded-for": "203.0.113.9" }),
        true,
      ),
    ).toBe("203.0.113.9");
    expect(
      clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "198.51.100.4" }), true),
    ).toBe("198.51.100.4");
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6" }), true)).toBeUndefined();
  });

  it("elsewhere uses x-real-ip, else the last X-Forwarded-For hop (added by the nearest proxy)", () => {
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6, 10.0.0.7" }), false)).toBe(
      "10.0.0.7",
    );
    expect(
      clientIpFromHeaders(h({ "x-real-ip": "::1", "x-forwarded-for": "6.6.6.6" }), false),
    ).toBe("::1");
  });

  it("drops values that are not IP addresses", () => {
    expect(clientIpFromHeaders(h({ "x-real-ip": "<script>" }), false)).toBeUndefined();
    expect(clientIpFromHeaders(h({ "x-vercel-forwarded-for": "not-an-ip" }), true)).toBeUndefined();
  });
});
