import type { Request } from "express";

import { MAX_TRUST_PROXY_HOPS } from "../config/env.schema";

export { MAX_TRUST_PROXY_HOPS };

/** `TRUST_PROXY_HOPS` as validated config (number) or a raw env string, plus `VERCEL`. */
export type TrustProxyEnv = {
  TRUST_PROXY_HOPS?: number | string;
  VERCEL?: string;
};

/**
 * How many reverse-proxy hops in front of the API Express should trust when
 * resolving `req.ip` (`app.set("trust proxy", hops)` in `create-app.ts`).
 *
 * Deployment model (docs/PRODUCTION.md → "Client IP & rate limits"): production
 * runs as a Vercel function behind exactly ONE trusted hop — Vercel's edge, which
 * overwrites `X-Forwarded-For` with the real client address. So on Vercel
 * (`VERCEL` is set at build and runtime) we trust 1 hop. `TRUST_PROXY_HOPS`
 * overrides this for other hosts (e.g. `1` behind Fly's proxy, `2` behind
 * Cloudflare → load balancer, `0` to disable). Local `pnpm dev:api` talks to
 * clients directly, so it trusts nothing and `req.ip` is the socket address.
 */
export function trustProxyHops(env: TrustProxyEnv = process.env): number {
  // The app passes the validated `TRUST_PROXY_HOPS` (env.schema.ts); the range
  // check stays here so a raw value can never widen the trust either.
  const configured = env.TRUST_PROXY_HOPS;
  const raw = typeof configured === "string" ? configured.trim() : configured;
  if (raw !== undefined && raw !== "") {
    const hops = Number(raw);
    if (Number.isInteger(hops) && hops >= 0 && hops <= MAX_TRUST_PROXY_HOPS) return hops;
  }
  return env.VERCEL ? 1 : 0;
}

/** IPv4-mapped IPv6 (`::ffff:203.0.113.7`) as Node reports it on dual-stack sockets. */
const IPV4_MAPPED_RE = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/** Trimmed address, with an IPv4-mapped IPv6 form reduced to plain IPv4. */
export function normalizeIp(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return IPV4_MAPPED_RE.exec(trimmed)?.[1] ?? trimmed;
}

/**
 * Client address for per-IP rate limits and abuse keys. Never log it.
 *
 * 1. When Express `trust proxy` is configured (Vercel, or `TRUST_PROXY_HOPS` -
 *    see {@link trustProxyHops}), `req.ip` already walks exactly the trusted
 *    hops from the right of `X-Forwarded-For` - use it.
 * 2. Otherwise no proxy is trusted, so every `X-Forwarded-For` value may have
 *    been written by the client itself (rotating it would dodge any per-IP
 *    limit). It is ignored: the key is the TCP peer, `req.socket.remoteAddress`.
 *    A self-hosted API behind a proxy must set `TRUST_PROXY_HOPS`, or every
 *    client shares the proxy's address (flagged at boot in production).
 */
export function clientIp(req: Request): string {
  const trust = typeof req.app?.get === "function" ? req.app.get("trust proxy") : undefined;
  if (trust) return req.ip?.trim() || "unknown";
  return normalizeIp(req.socket?.remoteAddress ?? req.ip) || "unknown";
}
