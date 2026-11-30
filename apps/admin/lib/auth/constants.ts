/** Edge-safe auth constants (no Node.js imports — safe for proxy). */
export const SESSION_COOKIE = "mt_admin_session";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** True when `ADMIN_URL` is unset or points at a loopback host (local `next dev`). */
function isLoopbackAdminUrl(raw: string | undefined): boolean {
  const value = raw?.trim();
  if (!value) return true;
  try {
    return LOOPBACK_HOSTS.has(new URL(value).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** True for a `Host` / `X-Forwarded-Host` value naming a loopback host (any port). */
export function isLoopbackHostHeader(raw: string | null | undefined): boolean {
  const value = raw?.split(",")[0]?.trim();
  if (!value) return false;
  try {
    return LOOPBACK_HOSTS.has(new URL(`http://${value}`).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Whether auth cookies (session, OAuth state, PKCE verifier) carry `Secure` for
 * the resolved admin origin. Always, except plain-http loopback (`next dev` on
 * localhost) in development, where a `Secure` cookie would never come back. An
 * unparseable origin is treated as production (Secure).
 */
export function isSecureAuthCookieOrigin(
  adminUrl: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  if (nodeEnv !== "development") return true;
  try {
    const url = new URL(adminUrl.trim());
    return !(url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname.toLowerCase()));
  } catch {
    return true;
  }
}

/**
 * Local-only auth bypass (super_admin). Never on Vercel preview/prod.
 * Requires NODE_ENV=development, no VERCEL, ADMIN_DEV_BYPASS_AUTH=1|true, an
 * `ADMIN_URL` that is unset or loopback, AND a request that itself arrived on a
 * loopback host: `requestHosts` is the request's `Host` plus any
 * `X-Forwarded-Host`, and every one present must be loopback. So `next dev -H
 * 0.0.0.0`, a LAN visitor or a tunnel (ngrok, …) never gets the synthetic
 * session even when the `.env` still says localhost.
 */
export function isLocalAuthBypassEnabled(
  requestHosts: readonly (string | null | undefined)[],
): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  if (process.env.VERCEL) return false;
  const flag = process.env.ADMIN_DEV_BYPASS_AUTH?.trim().toLowerCase();
  if (flag !== "1" && flag !== "true") return false;
  if (!isLoopbackAdminUrl(process.env.ADMIN_URL)) return false;
  const present = requestHosts.filter((h): h is string => Boolean(h?.trim()));
  return present.length > 0 && present.every(isLoopbackHostHeader);
}

/** `Host` + `X-Forwarded-Host` of a request, for {@link isLocalAuthBypassEnabled}. */
export function requestHostHeaders(headers: { get(name: string): string | null }): string[] {
  return [headers.get("host"), headers.get("x-forwarded-host")].filter(
    (h): h is string => h != null,
  );
}
