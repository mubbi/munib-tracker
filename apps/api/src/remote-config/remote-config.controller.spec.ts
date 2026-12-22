import { defaultRemoteConfig } from "@munib-tracker/shared/remote-config";
import type { Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { RemoteConfigController } from "./remote-config.controller";
import type { RemoteConfigService } from "./remote-config.service";

describe("RemoteConfigController", () => {
  it("returns the config with a short public cache keyed on the client build", async () => {
    const config = defaultRemoteConfig();
    const controller = new RemoteConfigController({
      get: async () => config,
    } as unknown as RemoteConfigService);
    const res = { setHeader: vi.fn(), vary: vi.fn() };

    await expect(controller.get(res as unknown as Response)).resolves.toBe(config);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "public, max-age=60");
    // Per-build X-App-Update-* headers ride on the response (version middleware).
    expect(res.vary.mock.calls.map(([field]) => field)).toEqual([
      "x-app-version",
      "x-app-platform",
    ]);
  });
});
