import {
  defaultRemoteConfig,
  REMOTE_CONFIG_MODEL_SOURCES_KEY,
  remoteConfigSwitchKey,
} from "@munib-tracker/shared/remote-config";
import type { Repository } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import type { AppRemoteConfigEntity } from "../database/entities";
import { RemoteConfigService } from "./remote-config.service";

function serviceWith(find: () => Promise<Array<Pick<AppRemoteConfigEntity, "key" | "value">>>) {
  const repo = { find: vi.fn(find) };
  const service = new RemoteConfigService(repo as unknown as Repository<AppRemoteConfigEntity>);
  return { service, repo };
}

describe("RemoteConfigService", () => {
  it("merges stored rows over the defaults", async () => {
    const { service } = serviceWith(async () => [
      { key: remoteConfigSwitchKey("masjid_finder"), value: { enabled: false } },
      {
        key: "banner",
        value: { id: "b1", message: "Maintenance tonight", severity: "info", platforms: null },
      },
    ]);
    const config = await service.get(0);
    expect(config.switches.masjid_finder).toBe(false);
    expect(config.switches.oauth_google).toBe(true);
    expect(config.banner?.message).toBe("Maintenance tonight");
    expect(config.modelSources).toEqual({});
  });

  it("serves admin model sources (D91)", async () => {
    const sha = "f".repeat(64);
    const { service } = serviceWith(async () => [
      {
        key: REMOTE_CONFIG_MODEL_SOURCES_KEY,
        value: { sources: { [sha]: ["https://models.example.org/m.onnx", "http://bad"] } },
      },
    ]);
    expect((await service.get(0)).modelSources).toEqual({
      [sha]: ["https://models.example.org/m.onnx"],
    });
  });

  it("reads the table at most once per cache window", async () => {
    const { service, repo } = serviceWith(async () => []);
    await service.get(0);
    await service.get(59_000);
    expect(repo.find).toHaveBeenCalledTimes(1);
    await service.get(60_001);
    expect(repo.find).toHaveBeenCalledTimes(2);
  });

  it("fails open to the defaults on a database error and retries next time", async () => {
    const { service, repo } = serviceWith(async () => {
      throw new Error("connection refused");
    });
    const warn = vi.spyOn(
      (service as unknown as { logger: { warn: (m: string) => void } }).logger,
      "warn",
    );
    warn.mockImplementation(() => undefined);
    await expect(service.get(0)).resolves.toEqual(defaultRemoteConfig());
    await service.get(1);
    expect(repo.find).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("connection refused"));
  });

  it("logs a non-Error failure as text and still serves the defaults", async () => {
    const { service } = serviceWith(() => Promise.reject("socket hang up"));
    const warn = vi
      .spyOn((service as unknown as { logger: { warn: (m: string) => void } }).logger, "warn")
      .mockImplementation(() => undefined);
    await expect(service.get()).resolves.toEqual(defaultRemoteConfig());
    expect(warn).toHaveBeenCalledWith(
      "Remote config read failed; serving defaults: socket hang up",
    );
  });
});
