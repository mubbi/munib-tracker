import { Test, type TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildResponse } from "../test-support/http";
import {
  DATABASE_HEALTH_CACHE_MS,
  DATABASE_HEALTH_TIMEOUT_MS,
  DatabaseHealthService,
} from "./database-health.service";
import { HealthController } from "./health.controller";

type FakeDataSource = { isInitialized: boolean; query: ReturnType<typeof vi.fn> };

async function setup(dataSource?: Partial<FakeDataSource>) {
  const fake: FakeDataSource = {
    isInitialized: true,
    query: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    ...dataSource,
  };
  const module: TestingModule = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [DatabaseHealthService, { provide: DataSource, useValue: fake }],
  }).compile();
  const controller = module.get(HealthController);
  const probe = async () => {
    const res = buildResponse();
    const body = await controller.getHealth(res);
    return { body, res };
  };
  return { controller, dataSource: fake, probe };
}

describe("HealthController", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers 200 { status: ok } when the database responds", async () => {
    const { probe, dataSource } = await setup();
    const { body, res } = await probe();

    // Status only: no Redis telemetry (or anything else) on an unauthenticated probe.
    expect(body).toEqual({ status: "ok" });
    expect(res.status).not.toHaveBeenCalled();
    expect(dataSource.query).toHaveBeenCalledWith("SELECT 1");
  });

  it("answers 503 { status: degraded } when the database is unreachable, with no detail", async () => {
    const { probe } = await setup({
      query: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432 (db-prod)")),
    });
    const { body, res } = await probe();

    expect(res.status).toHaveBeenCalledWith(503);
    expect(body).toEqual({ status: "degraded" });
    expect(JSON.stringify(body)).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|db-prod/);
  });

  it("is degraded when the data source never initialised", async () => {
    const { probe, dataSource } = await setup({ isInitialized: false });
    const { body, res } = await probe();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(body).toEqual({ status: "degraded" });
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it("is degraded when the ping does not answer within the timeout", async () => {
    vi.useFakeTimers();
    const { probe } = await setup({ query: vi.fn(() => new Promise(() => undefined)) });
    const pending = probe();
    await vi.advanceTimersByTimeAsync(DATABASE_HEALTH_TIMEOUT_MS + 1);
    const { body, res } = await pending;
    expect(res.status).toHaveBeenCalledWith(503);
    expect(body).toEqual({ status: "degraded" });
  });

  it("caches the result so repeated probes cannot hammer the database", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T00:00:00Z"));
    const { probe, dataSource } = await setup();

    for (let i = 0; i < 50; i += 1) await probe();
    expect(dataSource.query).toHaveBeenCalledTimes(1);

    // Still cached just before expiry, re-probed just after.
    vi.setSystemTime(Date.now() + DATABASE_HEALTH_CACHE_MS - 1);
    await probe();
    expect(dataSource.query).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 2);
    await probe();
    expect(dataSource.query).toHaveBeenCalledTimes(2);
  });

  it("caches a failure too, then recovers on the next probe after the window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T00:00:00Z"));
    const query = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    const { probe } = await setup({ query });

    expect((await probe()).body).toEqual({ status: "degraded" });
    expect((await probe()).body).toEqual({ status: "degraded" });
    expect(query).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + DATABASE_HEALTH_CACHE_MS + 1);
    const recovered = await probe();
    expect(recovered.body).toEqual({ status: "ok" });
    expect(recovered.res.status).not.toHaveBeenCalled();
  });

  it("shares one in-flight ping between concurrent probes", async () => {
    let release: (rows: unknown[]) => void = () => undefined;
    const query = vi.fn(() => new Promise<unknown[]>((resolve) => (release = resolve)));
    const { probe } = await setup({ query });

    const all = Promise.all([probe(), probe(), probe()]);
    await Promise.resolve();
    release([]);
    const results = await all;

    expect(query).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.body.status)).toEqual(["ok", "ok", "ok"]);
  });

  it("reports ok when the app runs without a database (OpenAPI export)", async () => {
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [DatabaseHealthService],
    }).compile();
    const res = buildResponse();
    await expect(module.get(HealthController).getHealth(res)).resolves.toEqual({ status: "ok" });
  });
});
