import { defaultRemoteConfig } from "@munib-tracker/shared/remote-config";
import type { Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { RemoteConfigController } from "./remote-config.controller";
import type { RemoteConfigService } from "./remote-config.service";

describe("RemoteConfigController", () => {
  it("returns the config with a short public cache header", async () => {
    const config = defaultRemoteConfig();
    const controller = new RemoteConfigController({
      get: async () => config,
    } as unknown as RemoteConfigService);
    const res = { setHeader: vi.fn() };

    await expect(controller.get(res as unknown as Response)).resolves.toBe(config);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "public, max-age=60");
  });
});
