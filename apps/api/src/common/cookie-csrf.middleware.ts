import type { NextFunction, Request, Response } from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cookies that authenticate a request on their own (`auth/auth-cookies.ts`).
 * Listed here rather than imported so `common/` does not depend on `auth/`;
 * `cookie-csrf.middleware.spec.ts` pins them to the real names.
 */
export const SESSION_COOKIE_NAMES = ["mt_access_token", "mt_refresh_token"] as const;

/**
 * Apple's `response_mode=form_post` callback: a cross-site POST from
 * `appleid.apple.com` by design. It is authenticated by the sealed PKCE session
 * cookie plus the authorization code (and `state`), not by a session cookie.
 */
const EXEMPT_PATHS = new Set(["/api/v1/auth/apple/oauth/callback"]);

export type CookieCsrfOptions = {
  /** The CORS allowlist (`parseCorsOrigins`); `false` when none is configured. */
  allowedOrigins: readonly string[] | false;
};

function headerValue(req: Request, name: string): string | undefined {
  const raw = req.headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function hasBearerCredential(req: Request): boolean {
  const authorization = headerValue(req, "authorization");
  if (!authorization?.startsWith("Bearer ")) return false;
  const token = authorization.slice("Bearer ".length).trim();
  // The web client's literal "cookie" marker is not a credential: the request
  // is still authenticated by the cookie (see `resolve-access-token.ts`).
  return token !== "" && token !== "cookie";
}

function hasSessionCookie(req: Request): boolean {
  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  if (!cookies) return false;
  return SESSION_COOKIE_NAMES.some((name) => {
    const value = cookies[name];
    return typeof value === "string" && value.trim() !== "";
  });
}

function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return null;
  }
}

function isSameHost(origin: string, req: Request): boolean {
  const host = headerValue(req, "host");
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Decides whether a state-changing request that is authenticated by a session
 * cookie comes from a page that is allowed to use that session.
 *
 * `SameSite=Lax` is site-scoped: any page on a sibling subdomain can still
 * submit a form to the API with the user's cookies. Browsers attach `Origin`
 * (and `Sec-Fetch-Site`) to every cross-origin unsafe request, so the origin
 * must be the API itself or on the CORS allowlist.
 */
export function isCookieRequestOriginAllowed(req: Request, options: CookieCsrfOptions): boolean {
  const origin = headerValue(req, "origin");
  if (origin) {
    const normalized = normalizeOrigin(origin);
    // `Origin: null` (sandboxed frame, some redirects) is never a trusted page.
    if (!normalized || normalized === "null") return false;
    if (isSameHost(normalized, req)) return true;
    const allowed = options.allowedOrigins || [];
    return allowed.some((entry) => normalizeOrigin(entry) === normalized);
  }

  // No Origin header. Browsers that omit it still send Fetch Metadata.
  const site = headerValue(req, "sec-fetch-site")?.toLowerCase();
  if (site) {
    // `none` = typed URL / bookmark, which cannot be an unsafe request anyway.
    return site === "same-origin" || site === "none";
  }

  // Neither header: not a browser page (curl, server-to-server, a native app
  // that kept cookies). CSRF needs a victim's browser, which always sends one.
  return true;
}

/**
 * Express middleware (registered after `cookie-parser`). Requests carrying an
 * `Authorization: Bearer` token are untouched - native apps, TVs and watches
 * never reach the origin check.
 */
export function cookieCsrfProtection(options: CookieCsrfOptions) {
  return function cookieCsrf(req: Request, res: Response, next: NextFunction): void {
    if (
      SAFE_METHODS.has(req.method.toUpperCase()) ||
      hasBearerCredential(req) ||
      !hasSessionCookie(req) ||
      EXEMPT_PATHS.has(req.path.replace(/\/+$/, "")) ||
      isCookieRequestOriginAllowed(req, options)
    ) {
      next();
      return;
    }
    res.status(403).json({
      statusCode: 403,
      message: "Cross-origin request blocked",
      error: "Forbidden",
    });
  };
}
