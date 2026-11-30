import { describe, expect, it } from "vitest";
import { normalizeClientIp, UNKNOWN_IP } from "./client-ip";

describe("normalizeClientIp", () => {
  it("keeps IPv4 addresses as-is", () => {
    expect(normalizeClientIp("203.0.113.9")).toBe("203.0.113.9");
  });

  it("collapses IPv6 addresses inside one /64 to the same key", () => {
    const a = normalizeClientIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
    const b = normalizeClientIp("2001:0DB8:0001:0002::1");
    expect(a).toBe("2001:db8:1:2::/64");
    expect(b).toBe(a);
  });

  it("separates different /64 networks", () => {
    expect(normalizeClientIp("2001:db8:1:3::1")).not.toBe(normalizeClientIp("2001:db8:1:2::1"));
  });

  it("handles :: compression, brackets and zone ids", () => {
    expect(normalizeClientIp("::1")).toBe("0:0:0:0::/64");
    expect(normalizeClientIp("[2001:db8::7]")).toBe("2001:db8:0:0::/64");
    expect(normalizeClientIp("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  it("maps IPv4-mapped IPv6 to plain IPv4", () => {
    expect(normalizeClientIp("::ffff:198.51.100.7")).toBe("198.51.100.7");
  });

  it("returns unknown for empty input and truncates non-IP junk", () => {
    expect(normalizeClientIp("  ")).toBe("unknown");
    expect(normalizeClientIp(undefined)).toBe("unknown");
    expect(normalizeClientIp("a".repeat(200))).toBe("a".repeat(64));
  });
});

describe("normalizeClientIp edge cases", () => {
  it("trims surrounding whitespace", () => {
    expect(normalizeClientIp("  203.0.113.9 \t")).toBe("203.0.113.9");
    expect(normalizeClientIp(null)).toBe("unknown");
  });

  it("expands the all-zero address and a full 8-group literal", () => {
    expect(normalizeClientIp("::")).toBe("0:0:0:0::/64");
    expect(normalizeClientIp("2001:db8:a:b:c:d:e:f")).toBe("2001:db8:a:b::/64");
  });

  it("drops leading zeros and lower-cases hex groups in the /64 key", () => {
    expect(normalizeClientIp("2001:0DB8:00AB:000C:1::")).toBe("2001:db8:ab:c::/64");
  });

  it("reads an embedded IPv4 tail on a full 6+2 literal as two groups", () => {
    expect(normalizeClientIp("1:2:3:4:5:6:1.2.3.4")).toBe("1:2:3:4::/64");
  });

  it("maps IPv4-mapped addresses in hex, upper-case and bracketed forms", () => {
    expect(normalizeClientIp("::ffff:c633:6407")).toBe("198.51.100.7");
    expect(normalizeClientIp("::FFFF:198.51.100.7")).toBe("198.51.100.7");
    expect(normalizeClientIp("[::ffff:198.51.100.7]")).toBe("198.51.100.7");
    expect(normalizeClientIp("0:0:0:0:0:ffff:0.0.0.0")).toBe("0.0.0.0");
    expect(normalizeClientIp("::ffff:255.255.255.255")).toBe("255.255.255.255");
  });

  it("does not treat other ::ffff-looking prefixes as IPv4-mapped", () => {
    // ::ffff:0:a.b.c.d (SIIT) and 1::ffff:a.b.c.d are ordinary IPv6.
    expect(normalizeClientIp("::ffff:0:198.51.100.7")).toBe("0:0:0:0::/64");
    expect(normalizeClientIp("1::ffff:198.51.100.7")).toBe("1:0:0:0::/64");
  });

  it("strips the port from a bracketed address and a zone id inside brackets", () => {
    expect(normalizeClientIp("[2001:db8:1:2::5]:443")).toBe("2001:db8:1:2::/64");
    expect(normalizeClientIp("[fe80::1%eth0]")).toBe("fe80:0:0:0::/64");
  });

  it("keeps an unterminated bracket as an unparsed key", () => {
    expect(normalizeClientIp("[")).toBe("[");
    expect(normalizeClientIp("[2001:db8::1")).toBe("[2001:db8::1");
  });

  it("returns non-IP values verbatim (under the column width)", () => {
    expect(normalizeClientIp("unknown")).toBe("unknown");
    expect(normalizeClientIp("not-an-ip")).toBe("not-an-ip");
    expect(normalizeClientIp("1.2.3.256")).toBe("1.2.3.256");
  });

  it.each([["%eth0"], ["[]"], ["[%x]"], ["[ ]"], ["%"], ["[%eth0]:443"], ["  %lo  "]])(
    "returns the unknown sentinel (never '') when %j is empty after bracket/zone stripping",
    (raw) => {
      expect(normalizeClientIp(raw)).toBe(UNKNOWN_IP);
    },
  );
});
