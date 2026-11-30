import { isIP } from "node:net";

type HeaderReader = { get(name: string): string | null };

function validIp(raw: string | null | undefined): string | undefined {
  const value = raw?.trim();
  if (!value || value.length > 64) return undefined;
  return isIP(value) ? value : undefined;
}

/**
 * Client IP for audit rows, from headers the platform sets — never the
 * client-supplied part of `X-Forwarded-For`.
 *
 * - **Vercel** (`VERCEL` set): `x-vercel-forwarded-for`, then `x-real-ip`. Vercel's
 *   edge writes both and overwrites anything the client sent.
 * - **Elsewhere** (local `next dev`, self-hosted behind one proxy): `x-real-ip`,
 *   else the LAST `X-Forwarded-For` hop — the one the nearest proxy appended. The
 *   first hop is whatever the client claimed and is trivially spoofed.
 *
 * Returns `undefined` rather than an unparseable value.
 */
export function clientIpFromHeaders(
  headers: HeaderReader,
  onVercel: boolean = Boolean(process.env.VERCEL),
): string | undefined {
  if (onVercel) {
    return (
      validIp(headers.get("x-vercel-forwarded-for")?.split(",")[0]) ??
      validIp(headers.get("x-real-ip"))
    );
  }
  const hops = headers.get("x-forwarded-for")?.split(",") ?? [];
  return validIp(headers.get("x-real-ip")) ?? validIp(hops.at(-1));
}
