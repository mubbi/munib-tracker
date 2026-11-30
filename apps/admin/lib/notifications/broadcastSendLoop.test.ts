import { describe, expect, it, vi } from "vitest";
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
  progressLabel,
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
