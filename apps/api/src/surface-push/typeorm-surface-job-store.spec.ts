import { randomUUID } from "node:crypto";
import { MAX_DELIVERY_ATTEMPTS, retryDelayMs } from "@munib-tracker/surface-push-delivery";
import { DataSource } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import { createAuthTestingModule } from "../../test/support/testing-module";
import { AuthService } from "../auth/auth.service";
import { resetMemoryRateLimits } from "../common/durable-rate-limit";
import { SurfacePushJobEntity, SurfacePushRegistrationEntity } from "../database/entities";
import { buildSurfaceJobRow, buildSurfaceRegistrationRow } from "../test-support/fixtures/push";
import { asRepository, buildMockRepository } from "../test-support/repositories";
import { TypeOrmSurfaceJobStore } from "./typeorm-surface-job-store";

const MINUTE = 60_000;

async function setup() {
  // Every test signs a guest in; keep the per-file count under the guest limiter.
  resetMemoryRateLimits();
  const module = await createAuthTestingModule([TypeOrmSurfaceJobStore]);
  const dataSource = module.get(DataSource);
  const jobs = dataSource.getRepository(SurfacePushJobEntity);
  const registrations = dataSource.getRepository(SurfacePushRegistrationEntity);
  const { userId } = await module.get(AuthService).createGuestSession({});

  const seedRegistration = (overrides: Partial<SurfacePushRegistrationEntity> = {}) =>
    registrations.save(registrations.create(buildSurfaceRegistrationRow(userId, overrides)));
  const seedJob = (registrationId: number, overrides: Partial<SurfacePushJobEntity> = {}) =>
    jobs.save(jobs.create(buildSurfaceJobRow(registrationId, overrides)));

  return {
    store: module.get(TypeOrmSurfaceJobStore),
    jobs,
    registrations,
    seedRegistration,
    seedJob,
  };
}

describe("TypeOrmSurfaceJobStore", () => {
  describe("claimJob", () => {
    it("moves a pending job to processing", async () => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id);

      await expect(store.claimJob(job.id)).resolves.toBe(true);
      expect(await jobs.findOneByOrFail({ id: job.id })).toMatchObject({
        status: "processing",
        attempts: 1,
      });
    });

    it("does not claim the same job twice", async () => {
      const { store, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id);
      await store.claimJob(job.id);

      await expect(store.claimJob(job.id)).resolves.toBe(false);
    });

    it("does not claim an unknown job", async () => {
      const { store } = await setup();
      await expect(store.claimJob(randomUUID())).resolves.toBe(false);
    });
  });

  describe("getJobWithRegistration", () => {
    it("maps a job and its registration to a delivery record", async () => {
      const { store, seedRegistration, seedJob } = await setup();
      const expiresAt = new Date("2030-01-01T00:00:00Z");
      const staleAt = new Date("2030-01-02T00:00:00Z");
      const reg = await seedRegistration({ expiresAt, channel: "web_push", target: "{}" });
      const job = await seedJob(reg.id, {
        channel: "web_push",
        staleAt,
        qstashMessageId: "msg-1",
        lastError: "prior",
      });

      const record = await store.getJobWithRegistration(job.id);

      expect(record).toMatchObject({
        id: job.id,
        registrationId: reg.id,
        channel: "web_push",
        phase: "upcoming",
        payloadJson: '{"title":"Asr"}',
        status: "pending",
        attempts: 0,
        staleAt,
        lastError: "prior",
        deliveredAt: null,
        qstashMessageId: "msg-1",
        registration: {
          id: reg.id,
          channel: "web_push",
          target: "{}",
          status: "active",
          expiresAt,
        },
      });
    });

    it("maps unset optional columns to null", async () => {
      const { store, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id);

      expect(await store.getJobWithRegistration(job.id)).toMatchObject({
        staleAt: null,
        lastError: null,
        registration: { expiresAt: null },
      });
    });

    it("returns null for an unknown job", async () => {
      const { store } = await setup();
      await expect(store.getJobWithRegistration(randomUUID())).resolves.toBeNull();
    });
  });

  describe("saveJob", () => {
    async function seedRecord() {
      const ctx = await setup();
      const job = await ctx.seedJob((await ctx.seedRegistration()).id, {
        qstashMessageId: "keep-me",
      });
      const record = await ctx.store.getJobWithRegistration(job.id);
      if (!record) throw new Error("missing record");
      return { ...ctx, record };
    }

    it("persists delivery state", async () => {
      const { store, jobs, record } = await seedRecord();
      const deliveredAt = new Date("2030-01-01T00:00:00Z");

      await store.saveJob({ ...record, status: "delivered", attempts: 2, deliveredAt });

      expect(await jobs.findOneByOrFail({ id: record.id })).toMatchObject({
        status: "delivered",
        attempts: 2,
        deliveredAt,
      });
    });

    it("keeps the stored QStash message id when the record has none", async () => {
      const { store, jobs, record } = await seedRecord();
      await store.saveJob({ ...record, qstashMessageId: null });
      expect((await jobs.findOneByOrFail({ id: record.id })).qstashMessageId).toBe("keep-me");
    });

    it("overwrites the QStash message id when one is given", async () => {
      const { store, jobs, record } = await seedRecord();
      await store.saveJob({ ...record, qstashMessageId: "msg-new" });
      expect((await jobs.findOneByOrFail({ id: record.id })).qstashMessageId).toBe("msg-new");
    });

    it("records only lastPushAt for a delivered push, never the target or its expiry", async () => {
      const { store, registrations, record } = await seedRecord();
      const lastPushAt = new Date("2030-01-01T00:00:00Z");

      await expect(
        store.saveRegistration({
          ...record.registration,
          target: "other",
          expiresAt: new Date("2020-01-01T00:00:00Z"),
          lastPushAt,
        }),
      ).resolves.toBe(true);

      expect(await registrations.findOneByOrFail({ id: record.registrationId })).toMatchObject({
        status: "active",
        target: record.registration.target,
        expiresAt: record.registration.expiresAt,
        lastPushAt,
      });
    });

    it("persists a status change on the registration the job was read with", async () => {
      const { store, registrations, record } = await seedRecord();

      await expect(
        store.saveRegistration({ ...record.registration, status: "invalid" }),
      ).resolves.toBe(true);

      expect((await registrations.findOneByOrFail({ id: record.registrationId })).status).toBe(
        "invalid",
      );
    });

    it("leaves a registration renewed during the push alone", async () => {
      const { store, registrations, record } = await seedRecord();
      const expiresAt = new Date(Date.now() + 49 * 60 * MINUTE);
      await registrations.update({ id: record.registrationId }, { expiresAt });

      await expect(
        store.saveRegistration({ ...record.registration, status: "expired" }),
      ).resolves.toBe(false);

      const row = await registrations.findOneByOrFail({ id: record.registrationId });
      expect(row.status).toBe("active");
      expect(row.expiresAt?.getTime()).toBe(expiresAt.getTime());
    });

    it("never overwrites an ended registration's status", async () => {
      const { store, registrations, record } = await seedRecord();
      await registrations.update({ id: record.registrationId }, { status: "ended" });

      await expect(
        store.saveRegistration({ ...record.registration, status: "invalid" }),
      ).resolves.toBe(false);

      expect((await registrations.findOneByOrFail({ id: record.registrationId })).status).toBe(
        "ended",
      );
    });

    it("does not re-insert a registration deleted during the push", async () => {
      const { store, registrations, record } = await seedRecord();
      await registrations.delete({ id: record.registrationId });

      await expect(
        store.saveRegistration({ ...record.registration, lastPushAt: new Date() }),
      ).resolves.toBe(false);

      expect(await registrations.findOneBy({ id: record.registrationId })).toBeNull();
    });
  });

  describe("cancelPendingForRegistration", () => {
    it("cancels only pending jobs and returns their QStash message ids", async () => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const reg = await seedRegistration();
      const withMessage = await seedJob(reg.id, { qstashMessageId: "msg-a" });
      const withoutMessage = await seedJob(reg.id, { qstashMessageId: null });
      const delivered = await seedJob(reg.id, { status: "delivered", qstashMessageId: "msg-d" });

      await expect(store.cancelPendingForRegistration(reg.id, "ended")).resolves.toEqual(["msg-a"]);
      expect(await jobs.findOneByOrFail({ id: withMessage.id })).toMatchObject({
        status: "cancelled",
        lastError: "ended",
      });
      expect((await jobs.findOneByOrFail({ id: withoutMessage.id })).status).toBe("cancelled");
      expect((await jobs.findOneByOrFail({ id: delivered.id })).status).toBe("delivered");
    });

    it("returns no message ids when nothing is pending", async () => {
      const { store, seedRegistration } = await setup();
      const reg = await seedRegistration();
      await expect(store.cancelPendingForRegistration(reg.id, "ended")).resolves.toEqual([]);
    });
  });

  describe("recoverExpiredLeases", () => {
    it.each<[string, number, string]>([
      ["keeps a fresh lease", -10 * MINUTE, "processing"],
      ["re-queues an expired lease", 10 * MINUTE, "pending"],
    ])("%s", async (_label, nowOffset, expected) => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id, { status: "processing" });

      await store.recoverExpiredLeases(MINUTE, new Date(Date.now() + nowOffset));

      expect((await jobs.findOneByOrFail({ id: job.id })).status).toBe(expected);
    });

    it("defaults to the current time", async () => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id, { status: "processing" });
      await store.recoverExpiredLeases(MINUTE);
      expect((await jobs.findOneByOrFail({ id: job.id })).status).toBe("processing");
    });

    it("backs the recovered job off instead of resending it at once", async () => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id, {
        status: "processing",
        attempts: 2,
      });
      const now = new Date(Date.now() + 10 * MINUTE);

      await store.recoverExpiredLeases(MINUTE, now);

      const row = await jobs.findOneByOrFail({ id: job.id });
      expect(row).toMatchObject({
        status: "pending",
        attempts: 2,
        lastError: "Recovered expired processing lease",
      });
      expect(row.nextAttemptAt?.getTime()).toBe(now.getTime() + retryDelayMs(2));
    });

    it("fails a recovered job that already used every attempt", async () => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id, {
        status: "processing",
        attempts: MAX_DELIVERY_ATTEMPTS,
      });

      await store.recoverExpiredLeases(MINUTE, new Date(Date.now() + 10 * MINUTE));

      expect(await jobs.findOneByOrFail({ id: job.id })).toMatchObject({
        status: "failed",
        nextAttemptAt: null,
      });
    });
  });

  describe("listDuePendingJobIds", () => {
    async function seedMixedJobs() {
      const ctx = await setup();
      const reg = await ctx.seedRegistration();
      const later = await ctx.seedJob(reg.id, { executeAt: new Date(Date.now() - 1_000) });
      const earlier = await ctx.seedJob(reg.id, { executeAt: new Date(Date.now() - 5_000) });
      await ctx.seedJob(reg.id, { executeAt: new Date(Date.now() + MINUTE) });
      await ctx.seedJob(reg.id, { status: "delivered", executeAt: new Date(Date.now() - 9_000) });
      return { ...ctx, later, earlier };
    }

    it("lists due pending jobs oldest first", async () => {
      const { store, earlier, later } = await seedMixedJobs();
      await expect(store.listDuePendingJobIds(10)).resolves.toEqual([earlier.id, later.id]);
    });

    it("honours the limit", async () => {
      const { store, earlier } = await seedMixedJobs();
      await expect(store.listDuePendingJobIds(1, new Date())).resolves.toEqual([earlier.id]);
    });

    it("skips jobs still backing off and sinks retried jobs behind fresh ones (JOB-4)", async () => {
      const { store, seedRegistration, seedJob } = await setup();
      const reg = await seedRegistration();
      const now = new Date();
      // Oldest executeAt, but it keeps failing: due again only in 5 minutes.
      await seedJob(reg.id, {
        executeAt: new Date(now.getTime() - 60 * MINUTE),
        nextAttemptAt: new Date(now.getTime() + 5 * MINUTE),
      });
      const retriedEarlier = await seedJob(reg.id, {
        executeAt: new Date(now.getTime() - 50 * MINUTE),
        nextAttemptAt: new Date(now.getTime() - 30_000),
      });
      const fresh = await seedJob(reg.id, { executeAt: new Date(now.getTime() - 10 * MINUTE) });

      await expect(store.listDuePendingJobIds(10, now)).resolves.toEqual([
        fresh.id,
        retriedEarlier.id,
      ]);
    });
  });

  describe("Expo receipt support (JOB-6)", () => {
    it("lists only delivered Expo jobs with an unchecked ticket old enough", async () => {
      const { store, seedRegistration, seedJob } = await setup();
      const reg = await seedRegistration();
      const now = Date.now();
      const due = await seedJob(reg.id, {
        status: "delivered",
        deliveredAt: new Date(now - 20 * MINUTE),
        expoTicketId: "ticket-due",
      });
      await seedJob(reg.id, {
        status: "delivered",
        deliveredAt: new Date(now - MINUTE),
        expoTicketId: "ticket-young",
      });
      await seedJob(reg.id, { status: "delivered", deliveredAt: new Date(now - 20 * MINUTE) });
      await seedJob(reg.id, { status: "pending", expoTicketId: "ticket-pending" });

      await expect(
        store.listUncheckedExpoTickets(new Date(now - 15 * MINUTE), 10),
      ).resolves.toEqual([
        {
          jobId: due.id,
          registrationId: reg.id,
          ticketId: "ticket-due",
          deliveredAt: expect.any(Date),
        },
      ]);

      await store.markExpoTicketsChecked([due.id]);
      await expect(store.listUncheckedExpoTickets(new Date(now), 10)).resolves.toEqual([
        expect.objectContaining({ ticketId: "ticket-young" }),
      ]);
    });

    it("invalidates only an active registration", async () => {
      const { store, registrations, seedRegistration } = await setup();
      const active = await seedRegistration();
      const ended = await seedRegistration({ status: "ended" });

      await store.invalidateRegistration(active.id);
      await store.invalidateRegistration(ended.id);

      expect((await registrations.findOneByOrFail({ id: active.id })).status).toBe("invalid");
      expect((await registrations.findOneByOrFail({ id: ended.id })).status).toBe("ended");
    });

    it("persists backoff and ticket fields through saveJob", async () => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const job = await seedJob((await seedRegistration()).id);
      const record = await store.getJobWithRegistration(job.id);
      if (!record) throw new Error("missing");
      const nextAttemptAt = new Date(Date.now() + MINUTE);

      await store.saveJob({ ...record, nextAttemptAt, expoTicketId: "t-1" });

      const stored = await jobs.findOneByOrFail({ id: job.id });
      expect(stored.nextAttemptAt?.getTime()).toBe(nextAttemptAt.getTime());
      expect(stored.expoTicketId).toBe("t-1");
      await expect(store.getJobWithRegistration(job.id)).resolves.toMatchObject({
        nextAttemptAt,
        expoTicketId: "t-1",
      });
    });
  });

  describe("hasNewerDueJob", () => {
    it.each<[string, Partial<SurfacePushJobEntity> | null, boolean]>([
      ["no other job exists", null, false],
      ["the newer job failed", { status: "failed" }, false],
      ["a newer job is pending", { status: "pending" }, true],
    ])("is %s when %s", async (_label, newer, expected) => {
      const { store, seedRegistration, seedJob } = await setup();
      const reg = await seedRegistration();
      const base = new Date(Date.now() - 10 * MINUTE);
      const job = await seedJob(reg.id, { executeAt: base });
      if (newer) {
        await seedJob(reg.id, { executeAt: new Date(base.getTime() + MINUTE), ...newer });
      }

      await expect(store.hasNewerDueJob(job, new Date())).resolves.toBe(expected);
    });
  });

  describe("expireRegistrations", () => {
    it("returns nothing when no registration is past expiry", async () => {
      const { store } = await setup();
      await expect(store.expireRegistrations(new Date())).resolves.toEqual([]);
    });

    it("expires only active registrations past their expiry", async () => {
      const { store, registrations, seedRegistration } = await setup();
      const expired = await seedRegistration({ expiresAt: new Date(Date.now() - 1_000) });
      const future = await seedRegistration({ expiresAt: new Date(Date.now() + MINUTE) });

      await expect(store.expireRegistrations(new Date())).resolves.toEqual([expired.id]);
      expect((await registrations.findOneByOrFail({ id: expired.id })).status).toBe("expired");
      expect((await registrations.findOneByOrFail({ id: future.id })).status).toBe("active");
    });
  });

  describe("retention", () => {
    it("purges inactive registrations last updated before the cutoff", async () => {
      const { store, registrations, seedRegistration } = await setup();
      const ended = await seedRegistration({ status: "ended" });
      const active = await seedRegistration();

      await expect(
        store.deleteOldInactiveRegistrations(new Date(Date.now() - 60 * MINUTE)),
      ).resolves.toBe(0);
      await expect(
        store.deleteOldInactiveRegistrations(new Date(Date.now() + 60 * MINUTE)),
      ).resolves.toBe(1);
      expect(await registrations.findOneBy({ id: ended.id })).toBeNull();
      expect(await registrations.findOneBy({ id: active.id })).not.toBeNull();
    });

    it("purges finished jobs last updated before the cutoff", async () => {
      const { store, jobs, seedRegistration, seedJob } = await setup();
      const reg = await seedRegistration();
      const delivered = await seedJob(reg.id, { status: "delivered" });
      const pending = await seedJob(reg.id);

      await expect(store.deleteOldJobs(new Date(Date.now() - 60 * MINUTE))).resolves.toBe(0);
      await expect(store.deleteOldJobs(new Date(Date.now() + 60 * MINUTE))).resolves.toBe(1);
      expect(await jobs.findOneBy({ id: delivered.id })).toBeNull();
      expect(await jobs.findOneBy({ id: pending.id })).not.toBeNull();
    });
  });

  describe("with a driver that omits affected row counts", () => {
    const builder = {
      update: () => builder,
      set: () => builder,
      where: () => builder,
      delete: () => builder,
      from: () => builder,
      execute: vi.fn().mockResolvedValue({}),
    };
    const store = new TypeOrmSurfaceJobStore(
      asRepository(buildMockRepository({ createQueryBuilder: vi.fn(() => builder) })),
      asRepository(buildMockRepository({ delete: vi.fn().mockResolvedValue({}) })),
    );

    it.each<[string, () => Promise<unknown>, unknown]>([
      ["claimJob", () => store.claimJob("job"), false],
      ["deleteOldJobs", () => store.deleteOldJobs(new Date()), 0],
      ["deleteOldInactiveRegistrations", () => store.deleteOldInactiveRegistrations(new Date()), 0],
    ])("%s treats the count as zero", async (_method, call, expected) => {
      await expect(call()).resolves.toBe(expected);
    });
  });
});
