import { describe, expect, it, vi } from "vitest";
import {
  EXPO_RECEIPT_DELAY_MS,
  EXPO_RECEIPT_MAX_AGE_MS,
  expiredLeaseUpdate,
  MAX_DELIVERY_ATTEMPTS,
  RETRY_BASE_DELAY_MS,
  retryDelayMs,
} from "./constants.js";
import type { ExpoPushReceipt } from "./expo.js";
import {
  checkExpoSurfaceReceipts,
  type DeliverSurfaceJobInput,
  type DispatchDueSurfaceJobsInput,
  deliverSurfaceJob,
  dispatchDueSurfaceJobs,
} from "./job-delivery.js";
import type {
  SurfaceDeliveryError,
  SurfaceJobRecord,
  SurfaceJobStore,
  SurfaceReceiptStore,
  SurfaceRegistrationRecord,
  SurfaceSender,
  SurfaceSendResult,
} from "./types.js";

type MemoryStore = SurfaceJobStore &
  SurfaceReceiptStore & {
    jobs: Map<string, SurfaceJobRecord>;
    registrations: Map<number, SurfaceRegistrationRecord>;
    leasedAt: Map<string, number>;
  };

function makeStore(seed?: {
  job?: Partial<SurfaceJobRecord>;
  registration?: Partial<SurfaceRegistrationRecord>;
}): MemoryStore {
  const registration: SurfaceRegistrationRecord = {
    id: 1,
    channel: "web_push",
    target: "target",
    status: "active",
    expiresAt: new Date(Date.now() + 60 * 60_000),
    lastPushAt: null,
    ...seed?.registration,
  };
  const job: SurfaceJobRecord = {
    id: "job-1",
    registrationId: registration.id,
    channel: registration.channel,
    phase: "markSalah",
    executeAt: new Date(Date.now() - 1_000),
    staleAt: new Date(Date.now() + 15 * 60_000),
    payloadJson: JSON.stringify({ title: "Asr" }),
    status: "pending",
    attempts: 0,
    lastError: null,
    deliveredAt: null,
    qstashMessageId: null,
    registration,
    ...seed?.job,
  };

  const jobs = new Map([[job.id, structuredClone(job)]]);
  const registrations = new Map([[registration.id, structuredClone(registration)]]);
  /** When each `processing` job was claimed (its lease start). */
  const leasedAt = new Map<string, number>();

  return {
    jobs,
    registrations,
    leasedAt,
    async claimJob(jobId) {
      const row = jobs.get(jobId);
      if (row?.status !== "pending") return false;
      row.status = "processing";
      row.attempts += 1;
      leasedAt.set(jobId, Date.now());
      return true;
    },
    async getJobWithRegistration(jobId) {
      const row = jobs.get(jobId);
      const reg = row ? registrations.get(row.registrationId) : undefined;
      if (!row || !reg) return null;
      return { ...structuredClone(row), registration: structuredClone(reg) };
    },
    async saveJob(next) {
      jobs.set(next.id, structuredClone(next));
    },
    async saveRegistration(next) {
      const row = registrations.get(next.id);
      if (!row) return false;
      if (next.status === "active") {
        row.lastPushAt = next.lastPushAt ?? null;
        return true;
      }
      const newer =
        next.expiresAt == null
          ? row.expiresAt != null
          : row.expiresAt == null || row.expiresAt > next.expiresAt;
      if (row.status !== "active" || newer) return false;
      row.status = next.status;
      return true;
    },
    async cancelPendingForRegistration(registrationId, reason) {
      const ids: string[] = [];
      for (const row of jobs.values()) {
        if (row.registrationId === registrationId && row.status === "pending") {
          if (row.qstashMessageId) ids.push(row.qstashMessageId);
          row.status = "cancelled";
          row.lastError = reason;
        }
      }
      return ids;
    },
    async recoverExpiredLeases(leaseMs, now = new Date()) {
      for (const row of jobs.values()) {
        const at = leasedAt.get(row.id);
        if (row.status !== "processing" || at == null || at > now.getTime() - leaseMs) continue;
        Object.assign(row, expiredLeaseUpdate(row.attempts, now));
      }
    },
    async listDuePendingJobIds(limit, now = new Date()) {
      return [...jobs.values()]
        .filter(
          (row) =>
            row.status === "pending" &&
            row.executeAt <= now &&
            (row.nextAttemptAt == null || row.nextAttemptAt <= now),
        )
        .sort((a, b) => a.executeAt.getTime() - b.executeAt.getTime())
        .slice(0, limit)
        .map((row) => row.id);
    },
    async hasNewerDueJob(target, now) {
      return [...jobs.values()].some(
        (row) =>
          row.id !== target.id &&
          row.registrationId === target.registrationId &&
          row.executeAt > target.executeAt &&
          row.executeAt <= now &&
          (row.status === "pending" || row.status === "processing" || row.status === "delivered"),
      );
    },
    async deleteOldJobs() {
      return 0;
    },
    async expireRegistrations(now) {
      const ids: number[] = [];
      for (const reg of registrations.values()) {
        if (reg.status === "active" && reg.expiresAt && reg.expiresAt <= now) {
          reg.status = "expired";
          ids.push(reg.id);
        }
      }
      return ids;
    },
    async deleteOldInactiveRegistrations() {
      return 0;
    },
    async listUncheckedExpoTickets(deliveredBefore, limit) {
      return [...jobs.values()]
        .filter(
          (row) =>
            row.status === "delivered" &&
            row.expoTicketId &&
            row.deliveredAt &&
            row.deliveredAt <= deliveredBefore,
        )
        .slice(0, limit)
        .map((row) => ({
          jobId: row.id,
          registrationId: row.registrationId,
          ticketId: row.expoTicketId as string,
          deliveredAt: row.deliveredAt as Date,
        }));
    },
    async markExpoTicketsChecked(jobIds) {
      for (const id of jobIds) {
        const row = jobs.get(id);
        if (row) row.expoTicketId = null;
      }
    },
    async invalidateRegistration(registrationId) {
      const reg = registrations.get(registrationId);
      if (reg) reg.status = "invalid";
    },
  };
}

type Seed = Parameters<typeof makeStore>[0] & { result?: SurfaceSendResult };

const GONE: SurfaceSendResult = {
  ok: false,
  status: 410,
  reason: "gone",
  retryable: false,
  invalidateToken: true,
};

function setup({ result = { ok: true }, ...seed }: Seed = {}) {
  const store = makeStore(seed);
  const send = vi.fn<SurfaceSender["send"]>(async () => result);
  const channel = store.jobs.get("job-1")?.channel ?? "web_push";
  const senders: DeliverSurfaceJobInput["senders"] =
    channel === "expo" ? { expo: { channel, send } } : { web_push: { channel, send } };
  const cancelScheduledMessages = vi.fn(async (_messageIds: string[]) => undefined);

  /** Adds a sibling of the seeded job on the same registration. */
  const addJob = (overrides: Partial<SurfaceJobRecord> & { id: string }) => {
    const seedJob = store.jobs.get("job-1");
    if (!seedJob) throw new Error("seed job missing");
    store.jobs.set(overrides.id, { ...structuredClone(seedJob), ...overrides });
  };
  const deliver = (input: Partial<DeliverSurfaceJobInput> = {}) =>
    deliverSurfaceJob({ store, senders, jobId: "job-1", cancelScheduledMessages, ...input });
  const dispatch = (input: Partial<DispatchDueSurfaceJobsInput> = {}) =>
    dispatchDueSurfaceJobs({ store, senders, cancelScheduledMessages, ...input });
  const job = () => store.jobs.get("job-1");
  const registration = () => store.registrations.get(1);

  return { store, send, cancelScheduledMessages, addJob, deliver, dispatch, job, registration };
}

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

describe("deliverSurfaceJob", () => {
  it("delivers a due job and caps Web Push TTL to the phase stale time", async () => {
    const { send, deliver, job } = setup();

    await deliver();

    expect(job()?.status).toBe("delivered");
    const ttl = send.mock.calls[0]?.[2]?.ttlSeconds ?? 0;
    expect(ttl).toBeGreaterThan(14 * 60);
    expect(ttl).toBeLessThanOrEqual(15 * 60);
  });

  it("rethrows an in-flight job as retryable instead of succeeding", async () => {
    const { send, deliver } = setup({ job: { status: "processing" } });

    await expect(deliver()).rejects.toMatchObject({
      code: "IN_FLIGHT",
      retryable: true,
    } satisfies Partial<SurfaceDeliveryError>);
    expect(send).not.toHaveBeenCalled();
  });

  it("treats a deleted (rescheduled) job as a no-op", async () => {
    const { store, send, deliver } = setup();
    store.jobs.clear();

    await expect(deliver()).resolves.toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves a too-early job pending without claiming it", async () => {
    const { deliver, job } = setup({ job: { executeAt: minutesFromNow(5) } });

    await expect(deliver()).rejects.toMatchObject({
      code: "TOO_EARLY",
    } satisfies Partial<SurfaceDeliveryError>);
    expect(job()?.status).toBe("pending");
  });

  it("cancels a stale Web Push phase instead of alerting late", async () => {
    const { send, deliver, job } = setup({
      job: { executeAt: minutesFromNow(-20), staleAt: minutesFromNow(-5) },
    });

    await deliver();

    expect(send).not.toHaveBeenCalled();
    expect(job()?.status).toBe("cancelled");
  });

  it("cancels an older job when a newer phase is already delivered", async () => {
    const { send, addJob, deliver, job } = setup({ job: { executeAt: minutesFromNow(-10) } });
    addJob({ id: "job-2", executeAt: minutesFromNow(-1), status: "delivered" });

    await deliver();

    expect(send).not.toHaveBeenCalled();
    expect(job()?.status).toBe("cancelled");
  });

  it("invalidates the registration and cancels remaining jobs on a gone target", async () => {
    const { store, addJob, cancelScheduledMessages, deliver, registration } = setup({
      result: GONE,
    });
    addJob({ id: "job-2", executeAt: minutesFromNow(30), qstashMessageId: "msg-2" });

    await deliver();

    expect(registration()?.status).toBe("invalid");
    expect(store.jobs.get("job-2")?.status).toBe("cancelled");
    expect(cancelScheduledMessages).toHaveBeenCalledWith(["msg-2"]);
  });

  it("invalidates the registration without a cancel callback", async () => {
    const { deliver, job, registration } = setup({ result: GONE });

    await deliver({ cancelScheduledMessages: undefined });

    expect(job()?.status).toBe("failed");
    expect(registration()?.status).toBe("invalid");
  });

  it.each(["delivered", "cancelled", "failed"] as const)(
    "is a no-op for a %s job",
    async (status) => {
      const { send, deliver, job } = setup({ job: { status } });

      await deliver();

      expect(send).not.toHaveBeenCalled();
      expect(job()?.status).toBe(status);
    },
  );

  it.each([
    ["finished the job", "delivered"],
    ["deleted the job", null],
  ] as const)("returns quietly when the claim loses to a worker that %s", async (_label, raced) => {
    const { store, send, deliver } = setup();
    store.claimJob = vi.fn(async () => {
      const row = store.jobs.get("job-1");
      if (raced === null) store.jobs.clear();
      else if (row) row.status = raced;
      return false;
    });

    await expect(deliver()).resolves.toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });

  it("throws IN_FLIGHT when the claim loses to a worker still processing", async () => {
    const { store, deliver } = setup();
    store.claimJob = vi.fn(async () => {
      const row = store.jobs.get("job-1");
      if (row) row.status = "processing";
      return false;
    });

    await expect(deliver()).rejects.toMatchObject({ code: "IN_FLIGHT", retryable: true });
  });

  it("throws NOT_FOUND when the job vanishes after a successful claim", async () => {
    const { store, deliver } = setup();
    const claim = store.claimJob.bind(store);
    store.claimJob = vi.fn(async (jobId: string) => {
      const claimed = await claim(jobId);
      store.jobs.clear();
      return claimed;
    });

    await expect(deliver()).rejects.toMatchObject({ code: "NOT_FOUND", retryable: false });
  });

  it("cancels the job when the registration is no longer active", async () => {
    const { send, deliver, job } = setup({ registration: { status: "invalid" } });

    await deliver();

    expect(send).not.toHaveBeenCalled();
    expect(job()).toMatchObject({
      status: "cancelled",
      lastError: "Registration is no longer active",
    });
  });

  it("cancels the job and expires the registration when it has lapsed", async () => {
    const { send, deliver, job, registration } = setup({
      registration: { expiresAt: minutesFromNow(-1) },
    });

    await deliver();

    expect(send).not.toHaveBeenCalled();
    expect(job()).toMatchObject({ status: "cancelled", lastError: "Registration expired" });
    expect(registration()?.status).toBe("expired");
  });

  it("resets the job to pending and throws NOT_CONFIGURED without a sender", async () => {
    const { deliver, job } = setup({ registration: { expiresAt: null } });

    await expect(deliver({ senders: {} })).rejects.toMatchObject({
      code: "NOT_CONFIGURED",
      retryable: true,
    });
    expect(job()).toMatchObject({
      status: "pending",
      lastError: "No sender configured for web_push",
    });
  });

  it("does not cap TTL for Expo jobs even when they are past staleAt", async () => {
    const now = new Date();
    const { send, deliver, job, registration } = setup({
      registration: { channel: "expo" },
      job: { channel: "expo", staleAt: minutesFromNow(-1) },
    });

    await deliver({ now });

    expect(send.mock.calls[0]?.[2]).toEqual({ ttlSeconds: undefined });
    expect(job()).toMatchObject({ status: "delivered", attempts: 1 });
    expect(registration()?.lastPushAt).toEqual(now);
  });

  it("does not cap TTL for Web Push jobs without staleAt", async () => {
    const { send, deliver } = setup({ job: { staleAt: null } });

    await deliver();

    expect(send.mock.calls[0]?.[2]).toEqual({ ttlSeconds: undefined });
  });

  it("floors the TTL at the minimum when staleAt is imminent", async () => {
    const now = new Date();
    const { send, deliver } = setup({
      job: { executeAt: new Date(now.getTime() - 1_000), staleAt: new Date(now.getTime() + 1_000) },
    });

    await deliver({ now });

    expect(send.mock.calls[0]?.[2]?.ttlSeconds).toBe(60);
  });

  it("marks the job failed on a permanent provider error", async () => {
    const { deliver, job, registration } = setup({
      result: { ok: false, reason: "payload too large", retryable: false, invalidateToken: false },
    });

    await expect(deliver()).resolves.toBe("failed");

    expect(job()).toMatchObject({ status: "failed", lastError: "payload too large", attempts: 1 });
    expect(registration()?.status).toBe("active");
  });

  it("keeps the job pending and throws TRANSIENT on a retryable error", async () => {
    const { deliver, job } = setup({
      result: {
        ok: false,
        status: 503,
        reason: "unavailable",
        retryable: true,
        invalidateToken: false,
      },
    });

    await expect(deliver()).rejects.toMatchObject({ code: "TRANSIENT", retryable: true });
    expect(job()).toMatchObject({ status: "pending", lastError: "unavailable" });
  });

  it("returns a processing job to pending with a truncated message when the sender throws", async () => {
    const { send, deliver, job } = setup();
    send.mockRejectedValue(new Error("x".repeat(2_000)));

    await expect(deliver()).rejects.toThrow();

    expect(job()?.status).toBe("pending");
    expect(job()?.lastError).toHaveLength(1_000);
  });

  it("stringifies non-Error throws from the store", async () => {
    const { store, deliver, job } = setup();
    store.hasNewerDueJob = vi.fn(async () => {
      throw "db down";
    });

    await expect(deliver()).rejects.toBe("db down");
    expect(job()).toMatchObject({ status: "pending", lastError: "db down" });
  });
});

describe("dispatchDueSurfaceJobs", () => {
  it("expires lapsed registrations and cancels their pending jobs", async () => {
    const { cancelScheduledMessages, dispatch, job, registration } = setup({
      registration: { expiresAt: minutesFromNow(-1) },
      job: { executeAt: minutesFromNow(10), qstashMessageId: "msg-1" },
    });

    await dispatch();

    expect(registration()?.status).toBe("expired");
    expect(job()?.status).toBe("cancelled");
    expect(cancelScheduledMessages).toHaveBeenCalledWith(["msg-1"]);
  });

  it("expires registrations without a cancel callback", async () => {
    const { dispatch, job } = setup({
      registration: { expiresAt: minutesFromNow(-1) },
      job: { executeAt: minutesFromNow(10) },
    });

    await expect(dispatch({ cancelScheduledMessages: undefined })).resolves.toMatchObject({
      processed: 0,
      cleaned: 0,
    });
    expect(job()?.status).toBe("cancelled");
  });

  it("keeps processing the batch when one job fails", async () => {
    const { store, addJob, dispatch, job } = setup();
    addJob({ id: "job-0", executeAt: minutesFromNow(-60) });
    vi.spyOn(store, "hasNewerDueJob").mockRejectedValueOnce(new Error("first fails"));

    const result = await dispatch({ batchSize: 5 });

    expect(result.processed).toBe(2);
    expect(store.jobs.get("job-0")).toMatchObject({ status: "pending", lastError: "first fails" });
    expect(job()?.status).toBe("delivered");
  });

  it("sums deleted jobs and registrations into the cleaned count", async () => {
    const { store, dispatch } = setup();
    store.deleteOldJobs = vi.fn(async () => 3);
    store.deleteOldInactiveRegistrations = vi.fn(async () => 2);

    await expect(dispatch()).resolves.toMatchObject({ cleaned: 5 });
    expect(store.deleteOldJobs).toHaveBeenCalledWith(expect.any(Date));
  });

  it("recovers expired leases and uses the default batch size", async () => {
    const now = new Date();
    const { store, dispatch } = setup();
    store.recoverExpiredLeases = vi.fn(async () => undefined);
    const listDue = vi.spyOn(store, "listDuePendingJobIds");

    await dispatch({ now });

    expect(store.recoverExpiredLeases).toHaveBeenCalledWith(expect.any(Number), now);
    expect(listDue).toHaveBeenCalledWith(50, now);
  });
});

describe("deliverSurfaceJob retries (JOB-4)", () => {
  const transient: SurfaceSendResult = {
    ok: false,
    status: 503,
    reason: "Transient Expo Push failure (503)",
    retryable: true,
    invalidateToken: false,
  };

  it("backs off exponentially and is not re-listed before the next attempt", async () => {
    const now = new Date();
    const { store, deliver, job } = setup({ result: transient });

    await expect(deliver({ now })).rejects.toMatchObject({ code: "TRANSIENT" });
    expect(job()).toMatchObject({ status: "pending", attempts: 1 });
    expect(job()?.nextAttemptAt?.getTime()).toBe(now.getTime() + RETRY_BASE_DELAY_MS);
    expect(await store.listDuePendingJobIds(10, now)).toEqual([]);

    const later = new Date(now.getTime() + RETRY_BASE_DELAY_MS);
    await expect(deliver({ now: later })).rejects.toMatchObject({ code: "TRANSIENT" });
    expect(job()?.nextAttemptAt?.getTime()).toBe(later.getTime() + retryDelayMs(2));
  });

  it("goes terminal failed after the last attempt and resolves (QStash stops)", async () => {
    const { send, deliver, job } = setup({
      result: transient,
      job: { attempts: MAX_DELIVERY_ATTEMPTS - 1 },
    });

    await expect(deliver()).resolves.toBe("failed");
    expect(send).toHaveBeenCalledOnce();
    expect(job()).toMatchObject({ status: "failed", attempts: MAX_DELIVERY_ATTEMPTS });
    expect(job()?.lastError).toContain("gave up after");
  });

  it("goes terminal failed when the sender keeps throwing", async () => {
    const { send, deliver, job } = setup({ job: { attempts: MAX_DELIVERY_ATTEMPTS - 1 } });
    send.mockRejectedValue(new Error("boom"));

    await expect(deliver()).resolves.toBe("failed");
    expect(job()?.status).toBe("failed");
  });

  it("counts a missing sender as an attempt and stops retrying eventually", async () => {
    const { deliver, job } = setup({
      registration: { expiresAt: null },
      job: { staleAt: null, attempts: MAX_DELIVERY_ATTEMPTS - 1 },
    });

    await expect(deliver({ senders: {} })).resolves.toBe("failed");
    expect(job()).toMatchObject({ status: "failed", attempts: MAX_DELIVERY_ATTEMPTS });
  });

  it("stores the Expo ticket id of a delivered job for the receipt check", async () => {
    const { deliver, job } = setup({
      registration: { channel: "expo" },
      job: { channel: "expo" },
      result: { ok: true, ticketId: "ticket-1" },
    });

    await expect(deliver()).resolves.toBe("delivered");
    expect(job()).toMatchObject({ status: "delivered", expoTicketId: "ticket-1" });
  });
});

describe("dispatchDueSurfaceJobs follow-ups (JOB-3 / JOB-7)", () => {
  it("reports a timed-out job by id and still runs expiry + purge", async () => {
    const { store, send, dispatch } = setup();
    send.mockResolvedValue({
      ok: false,
      reason: "Web Push request timed out",
      retryable: true,
      invalidateToken: false,
    });
    store.deleteOldJobs = vi.fn(async () => 0);
    const onError = vi.fn();

    await expect(dispatch({ onError })).resolves.toMatchObject({
      processed: 1,
      outcomes: { retrying: 1 },
    });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "TRANSIENT" }), {
      step: "deliver",
      jobId: "job-1",
    });
    expect(store.deleteOldJobs).toHaveBeenCalledOnce();
  });

  it("stops claiming new jobs once the time budget is spent", async () => {
    const { store, addJob, dispatch, job } = setup();
    addJob({ id: "job-0", executeAt: minutesFromNow(-60) });
    store.deleteOldJobs = vi.fn(async () => 0);

    await expect(dispatch({ timeBudgetMs: 0 })).resolves.toMatchObject({
      processed: 1,
      deferred: 1,
    });
    expect(job()?.status).toBe("pending");
    expect(store.deleteOldJobs).toHaveBeenCalledOnce();
  });

  it("runs the receipt check and survives a failing receipts fetch", async () => {
    const { store, dispatch } = setup();
    store.deleteOldJobs = vi.fn(async () => 0);
    const seed = store.jobs.get("job-1") as SurfaceJobRecord;
    store.jobs.set("job-1", {
      ...seed,
      status: "delivered",
      deliveredAt: minutesFromNow(-20),
      expoTicketId: "ticket-1",
    });
    const onError = vi.fn();
    const fetchExpoReceipts = vi.fn(
      async (_ids: string[]): Promise<Map<string, ExpoPushReceipt>> => {
        throw new Error("Expo receipts request failed (503)");
      },
    );

    await dispatch({ fetchExpoReceipts, onError });

    expect(fetchExpoReceipts).toHaveBeenCalledWith(["ticket-1"]);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), { step: "receipts" });
    expect(store.jobs.get("job-1")?.expoTicketId).toBe("ticket-1");
    expect(store.deleteOldJobs).toHaveBeenCalledOnce();
  });
});

describe("checkExpoSurfaceReceipts (JOB-6)", () => {
  function seedDelivered(minutesAgo: number) {
    const ctx = setup({ registration: { channel: "expo" }, job: { channel: "expo" } });
    const seed = ctx.store.jobs.get("job-1") as SurfaceJobRecord;
    ctx.store.jobs.set("job-1", {
      ...seed,
      status: "delivered",
      deliveredAt: minutesFromNow(-minutesAgo),
      expoTicketId: "ticket-1",
    });
    ctx.addJob({
      id: "job-2",
      status: "pending",
      executeAt: minutesFromNow(30),
      qstashMessageId: "msg-2",
      expoTicketId: null,
    });
    return ctx;
  }
  const receipts = (entries: Record<string, ExpoPushReceipt>) =>
    vi.fn(async (_ids: string[]) => new Map(Object.entries(entries)));

  it("invalidates the registration and cancels its jobs on DeviceNotRegistered", async () => {
    const { store, cancelScheduledMessages, registration } = seedDelivered(20);
    const fetchExpoReceipts = receipts({
      "ticket-1": { status: "error", details: { error: "DeviceNotRegistered" } },
    });

    await expect(
      checkExpoSurfaceReceipts({ store, fetchExpoReceipts, cancelScheduledMessages }),
    ).resolves.toEqual({ checked: 1, invalidated: 1 });

    expect(fetchExpoReceipts).toHaveBeenCalledWith(["ticket-1"]);
    expect(registration()?.status).toBe("invalid");
    expect(store.jobs.get("job-2")?.status).toBe("cancelled");
    expect(cancelScheduledMessages).toHaveBeenCalledWith(["msg-2"]);
    expect(store.jobs.get("job-1")?.expoTicketId).toBeNull();
  });

  it("marks ok receipts checked without touching the registration", async () => {
    const { store, registration } = seedDelivered(20);
    const fetchExpoReceipts = receipts({ "ticket-1": { status: "ok" } });

    await expect(checkExpoSurfaceReceipts({ store, fetchExpoReceipts })).resolves.toEqual({
      checked: 1,
      invalidated: 0,
    });
    expect(registration()?.status).toBe("active");
    expect(store.jobs.get("job-1")?.expoTicketId).toBeNull();
  });

  it("leaves tickets Expo has no receipt for yet", async () => {
    const { store } = seedDelivered(20);

    await checkExpoSurfaceReceipts({ store, fetchExpoReceipts: receipts({}) });
    expect(store.jobs.get("job-1")?.expoTicketId).toBe("ticket-1");
  });

  it("does not check tickets younger than the receipt delay", async () => {
    const { store } = seedDelivered(EXPO_RECEIPT_DELAY_MS / 60_000 - 1);
    const fetchExpoReceipts = receipts({});

    await checkExpoSurfaceReceipts({ store, fetchExpoReceipts });
    expect(fetchExpoReceipts).not.toHaveBeenCalled();
  });

  it("drops tickets older than the Expo receipt retention unchecked", async () => {
    const { store } = seedDelivered(EXPO_RECEIPT_MAX_AGE_MS / 60_000 + 5);
    const fetchExpoReceipts = receipts({});

    await expect(checkExpoSurfaceReceipts({ store, fetchExpoReceipts })).resolves.toEqual({
      checked: 0,
      invalidated: 0,
    });
    expect(fetchExpoReceipts).not.toHaveBeenCalled();
    expect(store.jobs.get("job-1")?.expoTicketId).toBeNull();
  });

  it("is a no-op for stores without receipt support", async () => {
    const fetchExpoReceipts = receipts({});

    await expect(
      checkExpoSurfaceReceipts({
        store: { cancelPendingForRegistration: async () => [] },
        fetchExpoReceipts,
      }),
    ).resolves.toEqual({ checked: 0, invalidated: 0 });
    expect(fetchExpoReceipts).not.toHaveBeenCalled();
  });
});

describe("deliverSurfaceJob racing a re-registration", () => {
  /** What `SurfacePushService.upsert` does while the provider call is in flight. */
  function reRegisterDuringSend(ctx: ReturnType<typeof setup>, result: SurfaceSendResult) {
    const expiresAt = minutesFromNow(49 * 60);
    ctx.send.mockImplementationOnce(async () => {
      const row = ctx.store.registrations.get(1);
      if (row) Object.assign(row, { status: "active", expiresAt });
      ctx.addJob({ id: "job-new", executeAt: minutesFromNow(30), status: "pending" });
      return result;
    });
    return { expiresAt };
  }

  it("keeps the new expiry when the old push succeeds", async () => {
    const ctx = setup();
    const { expiresAt } = reRegisterDuringSend(ctx, { ok: true });

    await expect(ctx.deliver()).resolves.toBe("delivered");

    expect(ctx.registration()).toMatchObject({ status: "active", expiresAt });
    expect(ctx.registration()?.lastPushAt).toBeInstanceOf(Date);
  });

  it("does not invalidate the newer registration or cancel its jobs", async () => {
    const ctx = setup();
    reRegisterDuringSend(ctx, GONE);

    await expect(ctx.deliver()).resolves.toBe("failed");

    expect(ctx.registration()?.status).toBe("active");
    expect(ctx.store.jobs.get("job-new")?.status).toBe("pending");
    expect(ctx.cancelScheduledMessages).not.toHaveBeenCalled();
  });

  it("never re-activates a registration that ended while the push was in flight", async () => {
    const ctx = setup();
    ctx.send.mockImplementationOnce(async () => {
      const row = ctx.store.registrations.get(1);
      if (row) row.status = "ended";
      return { ok: true };
    });

    await expect(ctx.deliver()).resolves.toBe("delivered");

    expect(ctx.registration()?.status).toBe("ended");
  });

  it("does not write anything for a registration deleted meanwhile", async () => {
    const ctx = setup();
    ctx.send.mockImplementationOnce(async () => {
      ctx.store.registrations.delete(1);
      return { ok: true };
    });

    await expect(ctx.deliver()).resolves.toBe("delivered");

    expect(ctx.store.registrations.has(1)).toBe(false);
  });
});

describe("processing lease recovery (attempts counted at claim)", () => {
  it("counts the attempt when the job is claimed, before the provider is called", async () => {
    const { store } = setup();
    await store.claimJob("job-1");
    expect(store.jobs.get("job-1")).toMatchObject({ status: "processing", attempts: 1 });
  });

  it("re-queues a dead worker's job with backoff instead of resending at once", async () => {
    const { store, dispatch, send, job } = setup();
    await store.claimJob("job-1"); // the worker dies here, mid-send
    const now = new Date(Date.now() + 10 * 60_000);

    await dispatch({ now });

    expect(send).not.toHaveBeenCalled();
    expect(job()).toMatchObject({
      status: "pending",
      attempts: 1,
      nextAttemptAt: new Date(now.getTime() + retryDelayMs(1)),
    });
  });

  it("fails a dead worker's job for good once the attempt cap is reached", async () => {
    const { store, dispatch, send, job } = setup({ job: { attempts: MAX_DELIVERY_ATTEMPTS - 1 } });
    await store.claimJob("job-1");

    await dispatch({ now: new Date(Date.now() + 10 * 60_000) });

    expect(send).not.toHaveBeenCalled();
    expect(job()).toMatchObject({
      status: "failed",
      attempts: MAX_DELIVERY_ATTEMPTS,
      nextAttemptAt: null,
    });
  });
});

describe("expiredLeaseUpdate", () => {
  it.each([0, 1, 3])("backs off after %i attempts", (attempts) => {
    const now = new Date("2030-01-01T00:00:00Z");
    expect(expiredLeaseUpdate(attempts, now)).toEqual({
      status: "pending",
      nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)),
      lastError: "Recovered expired processing lease",
    });
  });

  it("gives up at the attempt cap", () => {
    expect(expiredLeaseUpdate(MAX_DELIVERY_ATTEMPTS, new Date())).toMatchObject({
      status: "failed",
      nextAttemptAt: null,
    });
  });
});
