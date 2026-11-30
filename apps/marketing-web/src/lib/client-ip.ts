import { isIP } from "node:net";

/** `contact_messages.ipAddress` is varchar(64). */
export const MAX_IP_LENGTH = 64;
/** Key used when no client address can be determined. */
export const UNKNOWN_IP = "unknown";

/** Expand an IPv6 literal (no zone) into 8 numeric groups. */
function expandIpv6(address: string): number[] | null {
  let text = address;
  // Embedded IPv4 tail (::ffff:1.2.3.4) becomes two hex groups.
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const octets = tail.split(".").map(Number);
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return null;
    }
    const [a = 0, b = 0, c = 0, d = 0] = octets;
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves[1] ? halves[1].split(":") : [];
  let groups: string[];
  if (halves.length === 2) {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...Array<string>(fill).fill("0"), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  const numbers = groups.map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? Number.parseInt(g, 16) : -1));
  return numbers.some((n) => n < 0) ? null : numbers;
}

/**
 * Canonical rate-limit key for a client address. IPv6 addresses collapse to
 * their /64 (one subscriber typically controls the whole /64, so rotating
 * inside it must not mint new keys); IPv4-mapped IPv6 becomes plain IPv4.
 * Anything that is not an IP literal is returned trimmed and truncated.
 */
export function normalizeClientIp(raw: string | null | undefined): string {
  let value = raw?.trim() ?? "";
  if (!value) return UNKNOWN_IP;
  if (value.startsWith("[") && value.includes("]")) value = value.slice(1, value.indexOf("]"));
  const zone = value.indexOf("%");
  if (zone !== -1) value = value.slice(0, zone);
  // `%eth0`, `[]`, `[%x]` … are empty once the brackets / zone are gone: an
  // empty key would read as "no IP" downstream and skip the per-IP limit.
  value = value.trim();
  if (!value) return UNKNOWN_IP;

  if (isIP(value) === 6) {
    const groups = expandIpv6(value);
    if (groups) {
      if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
        const hi = groups[6] ?? 0;
        const lo = groups[7] ?? 0;
        return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
      }
      const prefix = groups
        .slice(0, 4)
        .map((g) => g.toString(16))
        .join(":");
      return `${prefix}::/64`;
    }
  }
  return value.slice(0, MAX_IP_LENGTH);
}
