import type { INestApplication } from "@nestjs/common";
import type { Express } from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CreateAppOptions } from "./create-app";
import { createVercelHandler } from "./vercel-handler";

/** A fake Nest app over the given Express instance: one route, a scripted `init`. */
function fakeNestApp(expressApp: Express, initResult: "ok" | Error) {
  expressApp.use((_req, res) => {
    res.json({ ok: true });
  });
  return {
    init: vi.fn(async () => {
      if (initResult instanceof Error) throw initResult;
    }),
    close: vi.fn(async () => undefined),
  };
}

describe("createVercelHandler", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retries a failed boot on a fresh Express instance and closes the failed app", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const instances: Express[] = [];
    const apps: ReturnType<typeof fakeNestApp>[] = [];
    const createApp = vi.fn(async ({ express }: CreateAppOptions) => {
      if (!express) throw new Error("expected an Express instance");
      instances.push(express);
      const app = fakeNestApp(express, apps.length === 0 ? new Error("init failed") : "ok");
      apps.push(app);
      return app as unknown as INestApplication;
    });
    const handler = createVercelHandler({ createApp, connectRedis: async () => undefined });

    await expect(handler({} as never, {} as never)).rejects.toThrow("init failed");
    expect(apps[0]?.close).toHaveBeenCalledTimes(1);

    const response = await request(handler).get("/anything");
    expect(response.status).toBe(200);
    expect(createApp).toHaveBeenCalledTimes(2);
    expect(instances[1]).not.toBe(instances[0]);
    expect(apps[1]?.close).not.toHaveBeenCalled();

    // Warm: later requests reuse the booted app.
    await request(handler).get("/again").expect(200);
    expect(createApp).toHaveBeenCalledTimes(2);
  });

  it("boots once for concurrent cold requests", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const createApp = vi.fn(
      async ({ express }: CreateAppOptions) =>
        fakeNestApp(express as Express, "ok") as unknown as INestApplication,
    );
    const handler = createVercelHandler({ createApp, connectRedis: async () => undefined });
    await Promise.all([request(handler).get("/a"), request(handler).get("/b")]);
    expect(createApp).toHaveBeenCalledTimes(1);
  });
});
