/**
 * Client-side driver for an immediate broadcast: call the batch route until the
 * server reports done (or waiting). Pure — the wizard's `useBroadcastSend` hook
 * passes a `fetch` wrapper and a progress callback — so the loop is unit-tested.
 */

export type BroadcastProgress = {
  broadcastId: number;
  totalUsers: number;
  usersProcessed: number;
  status: string;
};

export type ProcessRouteResponse = {
  done?: boolean;
  waiting?: boolean;
  error?: string;
  broadcast?: { usersProcessed?: number; status?: string; totalUsers?: number | null };
};

export type ProcessRequest = (
  broadcastId: number,
) => Promise<{ ok: boolean; body: ProcessRouteResponse }>;

const TERMINAL = new Set(["completed", "cancelled", "failed"]);

/** Hard stop so a server bug can never spin the browser forever (≈ 2.5M users). */
export const MAX_PROCESS_REQUESTS = 2_000;

/** The parts of a `fetch` Response {@link readProcessResponse} looks at. */
export type ProcessHttpResponse = {
  ok: boolean;
  status: number;
  redirected: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
};

export const SESSION_EXPIRED_MESSAGE =
  "Your admin session ended — sign in again, then check Broadcast history before retrying.";

/**
 * Turn the process route's HTTP response into a loop step. Anything that is not
 * the route's own JSON — a followed redirect (to /login), an HTML error page —
 * is a failure, so the loop stops instead of treating `{}` as "keep going".
 */
export async function readProcessResponse(
  res: ProcessHttpResponse,
): Promise<{ ok: boolean; body: ProcessRouteResponse }> {
  if (res.redirected || res.status === 401) {
    return { ok: false, body: { error: SESSION_EXPIRED_MESSAGE } };
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      ok: false,
      body: { error: `Unexpected response from the server (HTTP ${res.status})` },
    };
  }
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    return {
      ok: false,
      body: { error: `Unreadable response from the server (HTTP ${res.status})` },
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return {
      ok: false,
      body: { error: `Unexpected response from the server (HTTP ${res.status})` },
    };
  }
  return { ok: res.ok, body: parsed as ProcessRouteResponse };
}

/** Browser `fetch` of the manual batch route (wizard send + history "Process now"). */
export async function postBroadcastProcess(
  broadcastId: number,
): Promise<{ ok: boolean; body: ProcessRouteResponse }> {
  const res = await fetch(`/api/broadcasts/${broadcastId}/process`, { method: "POST" });
  return readProcessResponse(res);
}

export async function driveBroadcastBatches(
  broadcastId: number,
  totalUsers: number,
  request: ProcessRequest,
  onProgress: (progress: BroadcastProgress) => void,
): Promise<BroadcastProgress> {
  let progress: BroadcastProgress = {
    broadcastId,
    totalUsers,
    usersProcessed: 0,
    status: "processing",
  };
  onProgress(progress);
  for (let i = 0; i < MAX_PROCESS_REQUESTS; i += 1) {
    const { ok, body } = await request(broadcastId);
    if (!ok) throw new Error(body.error ?? "Batch processing failed");
    if (body.broadcast) {
      progress = {
        broadcastId,
        totalUsers: body.broadcast.totalUsers ?? totalUsers,
        usersProcessed: body.broadcast.usersProcessed ?? progress.usersProcessed,
        status: body.broadcast.status ?? progress.status,
      };
      onProgress(progress);
    }
    if (body.done === true || body.waiting === true || TERMINAL.has(progress.status)) {
      return progress;
    }
  }
  throw new Error("Broadcast is still running — check Broadcast history for progress");
}

/** Wizard Confirm is clickable only before the first submit of this session. */
export function canConfirmSend(state: {
  isSending: boolean;
  isRunning: boolean;
  sent: boolean;
}): boolean {
  return !state.isSending && !state.isRunning && !state.sent;
}

export function progressLabel(status: string): string {
  switch (status) {
    case "completed":
      return "Broadcast completed";
    case "cancelled":
      return "Broadcast cancelled";
    case "failed":
      return "Broadcast failed";
    default:
      return "Sending…";
  }
}
