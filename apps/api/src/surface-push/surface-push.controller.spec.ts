import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { GuestRetentionService } from "../auth/guest-retention.service";
import type { CirclePushService } from "../circles/circle-push.service";
import type { CircleRetentionService } from "../circles/circle-retention.service";
import type { FamilyDigestService } from "../circles/family-digest.service";
import type { CronRunRecorder } from "../cron-runs/cron-run-recorder.service";
import type { InboxRetentionService } from "../notifications/inbox-retention.service";
import { buildRequest, TEST_ACCESS_TOKEN, TEST_BEARER } from "../test-support/http";
import {
  buildConfigService,
  buildMockQStashService,
  buildQStashRequest,
  type TestEnv,
} from "../test-support/push";
import type { UpsertSurfacePushDto } from "./dto/surface-push.dto";
import { SurfacePushController } from "./surface-push.controller";
import type { SurfacePushService } from "./surface-push.service";
import type { SurfacePushQStashService } from "./surface-push-qstash.service";

const DISPATCH_RESULT = { claimed: 2, delivered: 2, failed: 0 };

function setup(env: TestEnv = { SURFACE_PUSH_CRON_SECRET: "  cron-secret  " }) {
  const service = {
    upsert: vi.fn().mockResolvedValue({ registrationId: 1, channel: "expo", scheduled: 1 }),
    lifecycle: vi.fn().mockResolvedValue(undefined),
    deleteRegistration: vi.fn().mockResolvedValue(undefined),
    deliver: vi.fn().mockResolvedValue(undefined),
    dispatchDue: vi.fn().mockResolvedValue(DISPATCH_RESULT),
  };
  const qstash = buildMockQStashService();
  const controller = new SurfacePushController(
    service as unknown as SurfacePushService,
    qstash as unknown as SurfacePushQStashService,
    buildConfigService(env),
  );
  return { controller, service, qstash };
}

describe("SurfacePushController", () => {
  it("upserts with the bearer token", async () => {
    const { controller, service } = setup();
    const dto: UpsertSurfacePushDto = { channel: "expo", target: "t", updates: [] };

    await expect(controller.upsert(TEST_BEARER, buildRequest(), dto)).resolves.toMatchObject({
      registrationId: 1,
    });
    expect(service.upsert).toHaveBeenCalledWith(TEST_ACCESS_TOKEN, dto);
  });

  it("forwards lifecycle updates", async () => {
    const { controller, service } = setup();
    await controller.lifecycle(TEST_BEARER, buildRequest(), 7, { state: "dismissed" });
    expect(service.lifecycle).toHaveBeenCalledWith(TEST_ACCESS_TOKEN, 7, { state: "dismissed" });
  });

  it("forwards registration deletes", async () => {
    const { controller, service } = setup();
    await controller.delete(TEST_BEARER, buildRequest(), 9);
    expect(service.deleteRegistration).toHaveBeenCalledWith(TEST_ACCESS_TOKEN, 9);
  });

  it("rejects requests without an access token", () => {
    const { controller } = setup();
    expect(() => controller.upsert(undefined, buildRequest(), {} as UpsertSurfacePushDto)).toThrow(
      UnauthorizedException,
    );
  });

  it("delivers a job when the QStash signature is valid", async () => {
    const { controller, service, qstash } = setup();
    const req = buildQStashRequest({ jobId: "j1" });

    await expect(controller.deliver("sig", req, { jobId: "j1" })).resolves.toEqual({ ok: true });
    expect(qstash.verify).toHaveBeenCalledWith("sig", req.rawBody);
    expect(service.deliver).toHaveBeenCalledWith("j1");
  });

  it("refuses delivery when the QStash signature is invalid", async () => {
    const { controller, service, qstash } = setup();
    qstash.verify.mockResolvedValue(false);

    await expect(
      controller.deliver("bad", buildQStashRequest({ jobId: "j1" }), { jobId: "j1" }),
    ).rejects.toThrow("Invalid QStash signature");
    expect(service.deliver).not.toHaveBeenCalled();
  });

  it("checks the QStash signature before looking at the body", async () => {
    const { controller, service, qstash } = setup();
    qstash.verify.mockResolvedValue(false);

    await expect(
      controller.deliver("bad", buildQStashRequest({ nope: 1 }), { nope: 1 }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(service.deliver).not.toHaveBeenCalled();
  });

  it("rejects a signed body without a usable jobId", async () => {
    const { controller, service } = setup();

    await expect(
      controller.deliver("sig", buildQStashRequest({ jobId: "" }), { jobId: "" }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.deliver).not.toHaveBeenCalled();
  });

  it.each([
    ["a null body", null],
    ["a non-object body", "job-1"],
    ["a numeric jobId", { jobId: 42 }],
    ["a blank jobId", { jobId: "   " }],
    ["an oversized jobId", { jobId: "j".repeat(129) }],
  ])("rejects a signed request with %s", async (_label, body) => {
    const { controller, service } = setup();

    await expect(controller.deliver("sig", buildQStashRequest(body), body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(service.deliver).not.toHaveBeenCalled();
  });

  it("accepts a jobId at the 128-character limit", async () => {
    const { controller, service } = setup();
    const jobId = "j".repeat(128);

    await controller.deliver("sig", buildQStashRequest({ jobId }), { jobId });
    expect(service.deliver).toHaveBeenCalledWith(jobId);
  });

  it("checks circle push receipts (JOB-6) from the same cron, even after a failed dispatch", async () => {
    const { service, qstash } = setup();
    service.dispatchDue.mockRejectedValueOnce(new Error("push provider down"));
    const circlePush = { checkReceipts: vi.fn().mockResolvedValue({ checked: 0, pruned: 0 }) };
    const controller = new SurfacePushController(
      service as unknown as SurfacePushService,
      qstash as unknown as SurfacePushQStashService,
      buildConfigService({ SURFACE_PUSH_CRON_SECRET: "cron-secret" }),
      undefined,
      undefined,
      circlePush as unknown as CirclePushService,
    );

    await expect(controller.dispatchDue("Bearer cron-secret")).rejects.toThrow(
      "push provider down",
    );
    expect(circlePush.checkReceipts).toHaveBeenCalledTimes(1);
    await expect(controller.dispatchDue("Bearer wrong")).rejects.toThrow(UnauthorizedException);
    expect(circlePush.checkReceipts).toHaveBeenCalledTimes(1);
  });

  it("logs the authenticated tick (D86) and ticks inbox retention (D81), even after a failure", async () => {
    const { service, qstash } = setup();
    const inboxRetention = { maybeRun: vi.fn().mockResolvedValue(undefined) };
    const cronRuns = { record: vi.fn((_id: string, fn: () => Promise<unknown>) => fn()) };
    const controller = new SurfacePushController(
      service as unknown as SurfacePushService,
      qstash as unknown as SurfacePushQStashService,
      buildConfigService({ SURFACE_PUSH_CRON_SECRET: "cron-secret" }),
      undefined,
      undefined,
      undefined,
      undefined,
      inboxRetention as unknown as InboxRetentionService,
      cronRuns as unknown as CronRunRecorder,
    );

    await expect(controller.dispatchDue("Bearer cron-secret")).resolves.toEqual(DISPATCH_RESULT);
    expect(cronRuns.record).toHaveBeenCalledWith("api:surface-push-dispatch", expect.any(Function));
    service.dispatchDue.mockRejectedValueOnce(new Error("push provider down"));
    await expect(controller.dispatchDue("Bearer cron-secret")).rejects.toThrow(
      "push provider down",
    );
    expect(inboxRetention.maybeRun).toHaveBeenCalledTimes(2);

    await expect(controller.dispatchDue("Bearer wrong")).rejects.toThrow(UnauthorizedException);
    expect(cronRuns.record).toHaveBeenCalledTimes(2);
  });

  it("dispatches due jobs with the trimmed cron secret", async () => {
    const { controller } = setup();
    await expect(controller.dispatchDue("Bearer cron-secret")).resolves.toEqual(DISPATCH_RESULT);
  });

  it("ticks the weekly family digest (D40) from the same cron", async () => {
    const { service, qstash } = setup();
    const familyDigest = { maybeRun: vi.fn().mockResolvedValue(undefined) };
    const controller = new SurfacePushController(
      service as unknown as SurfacePushService,
      qstash as unknown as SurfacePushQStashService,
      buildConfigService({ SURFACE_PUSH_CRON_SECRET: "cron-secret" }),
      familyDigest as unknown as FamilyDigestService,
    );
    await expect(controller.dispatchDue("Bearer cron-secret")).resolves.toEqual(DISPATCH_RESULT);
    expect(familyDigest.maybeRun).toHaveBeenCalledTimes(1);
    await expect(controller.dispatchDue("Bearer wrong")).rejects.toThrow(UnauthorizedException);
    expect(familyDigest.maybeRun).toHaveBeenCalledTimes(1);
  });

  it("runs the circles retention sweep (A4) from the same cron, never on a bad secret", async () => {
    const { service, qstash } = setup();
    const retention = { maybeRun: vi.fn().mockResolvedValue(undefined) };
    const controller = new SurfacePushController(
      service as unknown as SurfacePushService,
      qstash as unknown as SurfacePushQStashService,
      buildConfigService({ SURFACE_PUSH_CRON_SECRET: "cron-secret" }),
      undefined,
      retention as unknown as CircleRetentionService,
    );
    await expect(controller.dispatchDue("Bearer cron-secret")).resolves.toEqual(DISPATCH_RESULT);
    expect(retention.maybeRun).toHaveBeenCalledTimes(1);
    await expect(controller.dispatchDue("Bearer wrong")).rejects.toThrow(UnauthorizedException);
    expect(retention.maybeRun).toHaveBeenCalledTimes(1);
  });

  it("ticks the unverified-guest cleanup from the same cron, even after a failed dispatch", async () => {
    const { service, qstash } = setup();
    service.dispatchDue.mockRejectedValueOnce(new Error("push provider down"));
    const guestRetention = { maybeRun: vi.fn().mockResolvedValue(undefined) };
    const controller = new SurfacePushController(
      service as unknown as SurfacePushService,
      qstash as unknown as SurfacePushQStashService,
      buildConfigService({ SURFACE_PUSH_CRON_SECRET: "cron-secret" }),
      undefined,
      undefined,
      undefined,
      guestRetention as unknown as GuestRetentionService,
    );
    await expect(controller.dispatchDue("Bearer cron-secret")).rejects.toThrow(
      "push provider down",
    );
    expect(guestRetention.maybeRun).toHaveBeenCalledTimes(1);
    await expect(controller.dispatchDue("Bearer wrong")).rejects.toThrow(UnauthorizedException);
    expect(guestRetention.maybeRun).toHaveBeenCalledTimes(1);
  });

  it("still runs the digest and retention when the push dispatch fails", async () => {
    const { service, qstash } = setup();
    service.dispatchDue.mockRejectedValueOnce(new Error("push provider down"));
    const familyDigest = { maybeRun: vi.fn().mockResolvedValue(undefined) };
    const retention = { maybeRun: vi.fn().mockResolvedValue(undefined) };
    const controller = new SurfacePushController(
      service as unknown as SurfacePushService,
      qstash as unknown as SurfacePushQStashService,
      buildConfigService({ SURFACE_PUSH_CRON_SECRET: "cron-secret" }),
      familyDigest as unknown as FamilyDigestService,
      retention as unknown as CircleRetentionService,
    );
    await expect(controller.dispatchDue("Bearer cron-secret")).rejects.toThrow(
      "push provider down",
    );
    expect(familyDigest.maybeRun).toHaveBeenCalledTimes(1);
    expect(retention.maybeRun).toHaveBeenCalledTimes(1);
  });

  it.each<[string, string | undefined, TestEnv, string]>([
    [
      "a wrong secret",
      "Bearer wrong",
      { SURFACE_PUSH_CRON_SECRET: "s" },
      "Invalid surface push cron secret",
    ],
    ["no header", undefined, { SURFACE_PUSH_CRON_SECRET: "s" }, "Invalid surface push cron secret"],
    [
      "a blank configured secret",
      "Bearer ",
      { SURFACE_PUSH_CRON_SECRET: "  " },
      "Surface push cron is not configured",
    ],
    ["no configured secret", "Bearer s", {}, "Surface push cron is not configured"],
  ])("refuses dispatch with %s", async (_label, authorization, env, message) => {
    const { controller, service } = setup(env);
    await expect(controller.dispatchDue(authorization)).rejects.toThrow(message);
    expect(service.dispatchDue).not.toHaveBeenCalled();
  });
});
