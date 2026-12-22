import "server-only";
import { createCachedProbe } from "./cached-probe";
import { getAdminEnv } from "./env";
import {
  BROADCAST_CRON_STALE_AFTER_MS,
  type BroadcastCronHealth,
  broadcastCronHealth,
} from "./notifications/broadcastCronHealth";
import { CDN_PROBE_TARGETS, type CdnProbeResult, shapeCdnProbe } from "./platform-ops";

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

/**
 * Healthy only for a 2xx whose JSON body says `status: "ok"` — a 200 HTML page
 * (e.g. `API_URL` pointing at the marketing site) is not the API.
 */
export function isApiHealthy(httpOk: boolean, status: string | undefined): boolean {
  return httpOk && status === "ok";
}

export async function fetchApiHealth(): Promise<ApiHealth> {
  const { API_URL } = getAdminEnv();
  const url = `${API_URL.replace(/\/$/, "")}/api/v1/health`;
  const started = Date.now();
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    const status = parseApiHealthBody(await response.text());
    return {
      ok: isApiHealthy(response.ok, status),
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

/** A `process-broadcasts` run is expected every 15 min; older than this is stale. */
export const CRON_STALE_AFTER_MS = BROADCAST_CRON_STALE_AFTER_MS;

export type CronHealth = {
  state: "healthy" | "failing" | "stale" | "never" | "disabled" | "unconfigured";
  label: string;
  ok: boolean;
};

const CRON_HEALTH_LABELS: Record<BroadcastCronHealth["state"], Omit<CronHealth, "ok">> = {
  ok: { state: "healthy", label: "Running" },
  disabled: { state: "disabled", label: "Disabled (CRON_DISABLED)" },
  unconfigured: { state: "unconfigured", label: "ADMIN_CRON_SECRET not set" },
  never_ran: { state: "never", label: "No runs recorded" },
  stale: { state: "stale", label: "No recent run" },
  failing: { state: "failing", label: "Last run failed" },
};

/**
 * Plain-language state of the admin broadcast cron for the Platform page —
 * the same rules (and stale threshold) as the broadcast pages'
 * {@link broadcastCronHealth}, so the two never disagree.
 */
export function describeCronHealth(input: {
  latest: { status: string; startedAt: Date } | null;
  cronDisabled: boolean;
  secretConfigured: boolean;
  now?: Date;
}): CronHealth {
  const { state } = broadcastCronHealth({
    disabled: input.cronDisabled,
    secretConfigured: input.secretConfigured,
    lastRun: input.latest,
    now: input.now,
  });
  return { ...CRON_HEALTH_LABELS[state], ok: state === "ok" };
}

/** Cron switches from the admin env (config only). */
export function adminCronConfig(): { cronDisabled: boolean; secretConfigured: boolean } {
  const env = getAdminEnv();
  return { cronDisabled: env.CRON_DISABLED, secretConfigured: Boolean(env.ADMIN_CRON_SECRET) };
}

const CDN_PROBE_TIMEOUT_MS = 4_000;
const CDN_PROBE_TTL_MS = 5 * 60_000;

/** One HEAD per content source the app reads from (no body is downloaded). */
async function probeCdnTarget(target: (typeof CDN_PROBE_TARGETS)[number]): Promise<CdnProbeResult> {
  const started = Date.now();
  try {
    const res = await fetch(target.url, {
      method: "HEAD",
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(CDN_PROBE_TIMEOUT_MS),
    });
    return shapeCdnProbe(target, { status: res.status, latencyMs: Date.now() - started });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return shapeCdnProbe(target, {
      error: timedOut ? "timeout" : "network",
      latencyMs: Date.now() - started,
    });
  }
}

/**
 * Reachability of the Qur'an / hadith CDNs (jsDelivr + the GitHub raw
 * mirror), as seen from the admin's server — cached per instance for 5
 * minutes so page loads never hammer the CDNs.
 */
export const probeContentCdns = createCachedProbe(
  () => Promise.all(CDN_PROBE_TARGETS.map(probeCdnTarget)),
  CDN_PROBE_TTL_MS,
);
