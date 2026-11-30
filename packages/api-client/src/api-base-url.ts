/** Local API (`pnpm dev:api`) — the fallback outside production builds only. */
export const DEV_API_BASE_URL = "http://localhost:3001/api/v1";

/** Thrown by {@link getApiBaseUrl} in a production build that has no API URL configured. */
export class ApiBaseUrlMissingError extends Error {
  constructor() {
    super(
      "API base URL is not configured: set EXPO_PUBLIC_API_URL (Expo app) or NEXT_PUBLIC_API_URL " +
        "(Next.js) at build time. Production builds never fall back to " +
        `${DEV_API_BASE_URL}, which would send sessions to localhost over plain HTTP.`,
    );
    this.name = "ApiBaseUrlMissingError";
  }
}

/**
 * The API base URL (including `/api/v1`). `NEXT_PUBLIC_API_URL` wins over
 * `EXPO_PUBLIC_API_URL` when both are set. Without either: {@link DEV_API_BASE_URL}
 * in development and tests, an {@link ApiBaseUrlMissingError} in production
 * (`NODE_ENV=production`), so a misconfigured release fails loudly instead of
 * talking to localhost.
 *
 * Each variable is read as a literal `process.env.X` so Expo / Next inline it
 * at build time.
 */
export function getApiBaseUrl(): string {
  if (typeof process !== "undefined") {
    const next = process.env.NEXT_PUBLIC_API_URL?.trim();
    if (next) return next;
    const expo = process.env.EXPO_PUBLIC_API_URL?.trim();
    if (expo) return expo;
    if (process.env.NODE_ENV === "production") throw new ApiBaseUrlMissingError();
  }

  return DEV_API_BASE_URL;
}

/**
 * Join {@link getApiBaseUrl} with a relative path or absolute URL.
 *
 * Orval emits paths like `/api/v1/auth/me` while `EXPO_PUBLIC_API_URL` already
 * includes `/api/v1` — strip the duplicate prefix so callers don't 404.
 * Hand-written wrappers use short paths (`/auth/me`) and stay unchanged.
 */
export function resolveApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }

  const base = getApiBaseUrl().replace(/\/$/, "");
  let path = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;

  if (base.endsWith("/api/v1") && (path === "/api/v1" || path.startsWith("/api/v1/"))) {
    path = path.slice("/api/v1".length) || "/";
  }

  return `${base}${path === "/" ? "" : path}`;
}
