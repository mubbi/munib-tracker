import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BATCH_PUSH_BUDGET_MS,
  BATCH_WORST_CASE_MS,
  CRON_ROUTE_MAX_DURATION_S,
  createRunBudget,
  PROCESS_ROUTE_MAX_DURATION_S,
} from "./broadcastBudget";
import {
  type BroadcastProgress,
  canConfirmSend,
  driveBroadcastBatches,
  MAX_PROCESS_REQUESTS,
  type ProcessRequest,
  postBroadcastProcess,
  progressLabel,
  readProcessResponse,
  SESSION_EXPIRED_MESSAGE,
} from "./broadcastSendLoop";
import { PUSH_REQUEST_TIMEOUT_MS } from "./pushDelivery";

describe("canConfirmSend (wizard Confirm button)", () => {
  it("is enabled only before the session's first send", () => {
    expect(canConfirmSend({ isSending: false, isRunning: false, sent: false })).toBe(true);
    // While createAdminBroadcast is pending (the double-click window).
    expect(canConfirmSend({ isSending: true, isRunning: false, sent: false })).toBe(false);
    expect(canConfirmSend({ isSending: false, isRunning: true, sent: false })).toBe(false);
    // After a completed send — Confirm must not create a second broadcast.
    expect(canConfirmSend({ isSending: false, isRunning: false, sent: true })).toBe(false);
  });
});

describe("driveBroadcastBatches", () => {
  it("calls the process route until done and reports progress", async () => {
    const responses = [
      { ok: true, body: { done: false, broadcast: { usersProcessed: 200, status: "processing" } } },
      { ok: true, body: { done: true, broadcast: { usersProcessed: 350, status: "completed" } } },
    ];
    const request: ProcessRequest = vi.fn(async () => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected extra process request");
      return next;
    });
    const seen: BroadcastProgress[] = [];
    const final = await driveBroadcastBatches(9, 350, request, (p) => seen.push(p));
    expect(request).toHaveBeenCalledTimes(2);
    expect(final).toEqual({
      broadcastId: 9,
      totalUsers: 350,
      usersProcessed: 350,
      status: "completed",
    });
    expect(seen.map((p) => p.usersProcessed)).toEqual([0, 200, 350]);
  });

  it("stops on a cancelled broadcast and surfaces route errors", async () => {
    const cancelled: ProcessRequest = async () => ({
      ok: true,
      body: { done: false, broadcast: { status: "cancelled", usersProcessed: 10 } },
    });
    await expect(driveBroadcastBatches(1, 10, cancelled, () => {})).resolves.toMatchObject({
      status: "cancelled",
    });

    const failing: ProcessRequest = async () => ({
      ok: false,
      body: { error: "Broadcast processing failed" },
    });
    await expect(driveBroadcastBatches(1, 10, failing, () => {})).rejects.toThrow(
      "Broadcast processing failed",
    );
  });

  it("falls back to a generic message when a failed route sends no error", async () => {
    const failing: ProcessRequest = async () => ({ ok: false, body: {} });
    await expect(driveBroadcastBatches(1, 10, failing, () => {})).rejects.toThrow(
      "Batch processing failed",
    );
  });

  it("returns the current progress when the server says the broadcast is waiting", async () => {
    const request: ProcessRequest = vi.fn(async () => ({ ok: true, body: { waiting: true } }));
    const seen: BroadcastProgress[] = [];
    const final = await driveBroadcastBatches(4, 80, request, (p) => seen.push(p));
    expect(request).toHaveBeenCalledTimes(1);
    expect(final).toEqual({
      broadcastId: 4,
      totalUsers: 80,
      usersProcessed: 0,
      status: "processing",
    });
    // No broadcast snapshot in the body, so only the initial progress was reported.
    expect(seen).toEqual([final]);
  });

  it("keeps earlier counts when a snapshot omits them and takes the server's total", async () => {
    const responses = [
      { ok: true, body: { broadcast: { usersProcessed: 30, status: "processing" } } },
      { ok: true, body: { broadcast: { totalUsers: 120 } } },
      { ok: true, body: { broadcast: { totalUsers: null, status: "failed" } } },
    ];
    const request: ProcessRequest = async () => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected extra process request");
      return next;
    };
    const seen: BroadcastProgress[] = [];
    const final = await driveBroadcastBatches(2, 100, request, (p) => seen.push(p));
    expect(seen.slice(1)).toEqual([
      { broadcastId: 2, totalUsers: 100, usersProcessed: 30, status: "processing" },
      { broadcastId: 2, totalUsers: 120, usersProcessed: 30, status: "processing" },
      { broadcastId: 2, totalUsers: 100, usersProcessed: 30, status: "failed" },
    ]);
    expect(final.status).toBe("failed");
    expect(responses).toHaveLength(0);
  });

  it("gives up after MAX_PROCESS_REQUESTS non-terminal batches", async () => {
    const request = vi.fn<ProcessRequest>(async () => ({
      ok: true,
      body: { done: false, broadcast: { status: "processing" } },
    }));
    await expect(driveBroadcastBatches(3, 5, request, () => {})).rejects.toThrow(
      "Broadcast is still running — check Broadcast history for progress",
    );
    expect(request).toHaveBeenCalledTimes(MAX_PROCESS_REQUESTS);
  });

  it("labels terminal states", () => {
    expect(progressLabel("completed")).toBe("Broadcast completed");
    expect(progressLabel("cancelled")).toBe("Broadcast cancelled");
    expect(progressLabel("failed")).toBe("Broadcast failed");
    expect(progressLabel("processing")).toBe("Sending…");
  });
});

describe("broadcast run budget", () => {
  it("fits a worst-case batch (push budget + DB) inside both function limits", () => {
    expect(PUSH_REQUEST_TIMEOUT_MS).toBeLessThan(BATCH_PUSH_BUDGET_MS);
    expect(BATCH_WORST_CASE_MS).toBeLessThan(PROCESS_ROUTE_MAX_DURATION_S * 1000);
    expect(BATCH_WORST_CASE_MS).toBeLessThan(CRON_ROUTE_MAX_DURATION_S * 1000);
  });

  it("always allows the first batch and refuses one that could overrun the limit", () => {
    let clock = 1_000;
    const budget = createRunBudget(PROCESS_ROUTE_MAX_DURATION_S, () => clock);
    expect(budget.canStartBatch()).toBe(true);
    clock += 20_000;
    expect(budget.canStartBatch()).toBe(true);
    clock += 1;
    expect(budget.canStartBatch()).toBe(false);
    expect(budget.pushDeadline()).toBe(clock + BATCH_PUSH_BUDGET_MS);
  });
});

describe("readProcessResponse", () => {
  const response = (init: {
    ok?: boolean;
    status?: number;
    redirected?: boolean;
    contentType?: string | null;
    json?: () => Promise<unknown>;
  }) => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    redirected: init.redirected ?? false,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-type" ? (init.contentType ?? null) : null,
    },
    json: init.json ?? (async () => ({})),
  });

  it("passes the route's JSON through", async () => {
    const body = { done: true, broadcast: { status: "completed" } };
    await expect(
      readProcessResponse(
        response({ contentType: "application/json; charset=utf-8", json: async () => body }),
      ),
    ).resolves.toEqual({ ok: true, body });
  });

  it("treats a followed redirect (e.g. to /login) as a failure, not a 2xx batch", async () => {
    await expect(
      readProcessResponse(response({ redirected: true, contentType: "text/html" })),
    ).resolves.toEqual({ ok: false, body: { error: SESSION_EXPIRED_MESSAGE } });
  });

  it("treats 401 as an ended session", async () => {
    await expect(
      readProcessResponse(
        response({
          ok: false,
          status: 401,
          contentType: "application/json",
          json: async () => ({ error: "Unauthorized" }),
        }),
      ),
    ).resolves.toEqual({ ok: false, body: { error: SESSION_EXPIRED_MESSAGE } });
  });

  it("fails on non-JSON or unreadable bodies", async () => {
    expect((await readProcessResponse(response({ contentType: "text/html" }))).ok).toBe(false);
    const unreadable = await readProcessResponse(
      response({
        contentType: "application/json",
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      }),
    );
    expect(unreadable.ok).toBe(false);
  });

  it.each([null, "done", 42])("fails on a JSON body that is not an object (%s)", async (body) => {
    await expect(
      readProcessResponse(
        response({ status: 502, contentType: "application/json", json: async () => body }),
      ),
    ).resolves.toEqual({
      ok: false,
      body: { error: "Unexpected response from the server (HTTP 502)" },
    });
  });

  it("names the HTTP status when there is no content type at all", async () => {
    await expect(
      readProcessResponse(response({ status: 500, contentType: null })),
    ).resolves.toEqual({
      ok: false,
      body: { error: "Unexpected response from the server (HTTP 500)" },
    });
  });

  it("keeps the route's own error for a JSON 403/500", async () => {
    await expect(
      readProcessResponse(
        response({
          ok: false,
          status: 403,
          contentType: "application/json",
          json: async () => ({ error: "Forbidden" }),
        }),
      ),
    ).resolves.toEqual({ ok: false, body: { error: "Forbidden" } });
  });

  it("stops the driver on the first non-JSON step instead of looping", async () => {
    const request: ProcessRequest = vi.fn(async () =>
      readProcessResponse(response({ redirected: true, contentType: "text/html" })),
    );
    await expect(driveBroadcastBatches(1, 10, request, () => undefined)).rejects.toThrow(
      SESSION_EXPIRED_MESSAGE,
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("postBroadcastProcess", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs the broadcast's batch route and reads the JSON reply", async () => {
    const body = { done: false, broadcast: { usersProcessed: 5, status: "processing" } };
    const fetchMock = vi.fn(async () =>
      Response.json(body, { status: 200, headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(postBroadcastProcess(17)).resolves.toEqual({ ok: true, body });
    expect(fetchMock).toHaveBeenCalledWith("/api/broadcasts/17/process", { method: "POST" });
  });
});
