import { describe, expect, it, vi } from "vitest";

/**
 * `normalizeClientIp` only expands literals that `node:net` already accepts as
 * IPv6, so the parser's own rejection paths are unreachable with real input.
 * Here `isIP` is forced to report "6" for malformed literals to prove the
 * parser still refuses them (the raw value is kept instead of a bogus /64).
 */
const FORCED_V6 = new Set([
  "::ffff:1.2.3",
  "::ffff:1.2.3.x",
  "::ffff:1.2.3.256",
  "::ffff:1.2.3.-1",
  "::ffff:1.2.3.4.5",
  "1::2::3",
  "1:2:3:4::5:6:7:8",
  "1:2:3",
  "1:2:3:4:5:6:7:8:9",
  "g:0:0:0:0:0:0:0",
  "12345:0:0:0:0:0:0:0",
]);

vi.mock("node:net", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:net")>();
  return {
    ...actual,
    isIP: (input: string) => (FORCED_V6.has(input) ? 6 : actual.isIP(input)),
  };
});

const { normalizeClientIp, MAX_IP_LENGTH } = await import("./client-ip");

describe("normalizeClientIp IPv6 parser rejections", () => {
  it.each([
    ["an embedded IPv4 tail with three octets", "::ffff:1.2.3"],
    ["an embedded IPv4 tail with five octets", "::ffff:1.2.3.4.5"],
    ["a non-numeric embedded IPv4 octet", "::ffff:1.2.3.x"],
    ["an embedded IPv4 octet above 255", "::ffff:1.2.3.256"],
    ["a negative embedded IPv4 octet", "::ffff:1.2.3.-1"],
    ["two :: compressions", "1::2::3"],
    ["a :: compression with no room left", "1:2:3:4::5:6:7:8"],
    ["too few groups", "1:2:3"],
    ["too many groups", "1:2:3:4:5:6:7:8:9"],
    ["a non-hex group", "g:0:0:0:0:0:0:0"],
    ["a group wider than 16 bits", "12345:0:0:0:0:0:0:0"],
  ])("keeps the raw value for %s instead of inventing a /64", (_label, literal) => {
    expect(normalizeClientIp(literal)).toBe(literal);
  });

  it("still truncates a rejected literal to the column width", () => {
    const long = `${"1:".repeat(40)}1`;
    FORCED_V6.add(long);
    expect(normalizeClientIp(long)).toBe(long.slice(0, MAX_IP_LENGTH));
  });

  it("parses well-formed literals normally under the same mock", () => {
    expect(normalizeClientIp("2001:db8:aa:bb::1")).toBe("2001:db8:aa:bb::/64");
    expect(normalizeClientIp("::ffff:10.0.0.1")).toBe("10.0.0.1");
  });
});
