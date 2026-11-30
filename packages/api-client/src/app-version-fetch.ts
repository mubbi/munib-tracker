/**
 * Explicit `GET /version/meta` check, routed through {@link apiFetch} so it gets
 * the same timeout, app-reload gate, in-flight accounting, origin-scoped auth
 * and version-header handling as every other API call. Lives apart from
 * `app-version-store.ts` because the mutator imports that module.
 */
import { type AppVersionMeta, getAppVersionInfo, parseAppVersionMeta } from "./app-version-store";
import { apiFetch } from "./mutator";

/** Version checks are background work — give up sooner than a user action. */
export const APP_VERSION_FETCH_TIMEOUT_MS = 15_000;

/**
 * Explicit version check (no auth required). Used on launch, every 30 minutes, and on
 * app refocus when the user may not trigger other API calls (e.g. logged out).
 * Resolves `null` on any failure (offline, timeout, non-2xx, malformed body, no
 * API URL configured) — never throws.
 */
export async function fetchAppVersionMeta(accessToken?: string): Promise<AppVersionMeta | null> {
  const { version, platform } = getAppVersionInfo();
  try {
    const body = await apiFetch<unknown>(
      {
        url: "/version/meta",
        method: "GET",
        params: { version, platform },
        headers: { accept: "application/json" },
      },
      {
        // Public endpoint: a 401 is not a session problem. `apiFetch` never sends
        // the web cookie-session marker as Bearer.
        accessToken,
        skipAuthRefresh: true,
        timeoutMs: APP_VERSION_FETCH_TIMEOUT_MS,
      },
    );
    return parseAppVersionMeta(body);
  } catch {
    return null;
  }
}
