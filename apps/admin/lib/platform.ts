import "server-only";
import { getAdminEnv } from "./env";

/**
 * Munib API liveness — `GET /api/v1/health`. The API returns only `{ status }`
 * (no service name, timestamp or Redis snapshot — API-SEC-13), so this reports
 * reachability, HTTP status, the `status` field and round-trip time.
 */
export type ApiHealth = {
  ok: boolean;
  httpStatus?: number;
  /** `status` from the JSON body (e.g. "ok"). */
  status?: string;
  latencyMs?: number;
  error?: string;
};

export function parseApiHealthBody(body: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && "status" in parsed) {
      const status = (parsed as { status: unknown }).status;
      return typeof status === "string" ? status.slice(0, 40) : undefined;
    }
  } catch {
    // Non-JSON body
  }
  return undefined;
}

export async function fetchApiHealth(): Promise<ApiHealth> {
  const { API_URL } = getAdminEnv();
  const url = `${API_URL.replace(/\/$/, "")}/api/v1/health`;
  const started = Date.now();
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    const status = parseApiHealthBody(await response.text());
    return {
      ok: response.ok && (status === undefined || status === "ok"),
      httpStatus: response.status,
      status,
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "fetch failed" };
  }
}

/** Whether the admin's own `REDIS_URL` (broadcast cron leader lock) is set — config only, no probe. */
export function adminCronRedisConfigured(): boolean {
  return Boolean(getAdminEnv().REDIS_URL);
}
