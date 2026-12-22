import { TurboModuleRegistry } from "react-native";

import { captureAppException } from "@/lib/sentry";

import { isNitroReady, resetNitroReadyForTests } from "./nitro-ready";

jest.unmock("@/lib/crypto/nitro-ready");
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));

const g = globalThis as { NitroModulesProxy?: unknown };
const turboGet = jest.spyOn(TurboModuleRegistry, "get");
const capture = jest.mocked(captureAppException);

function nitroModule(install: () => string | null | undefined) {
  turboGet.mockReturnValue({ install } as never);
}

beforeEach(() => {
  resetNitroReadyForTests();
  delete g.NitroModulesProxy;
  turboGet.mockReset();
  capture.mockClear();
});

afterAll(() => {
  delete g.NitroModulesProxy;
  turboGet.mockRestore();
});

describe("isNitroReady", () => {
  it("is ready without probing once Nitro's proxy is installed", () => {
    g.NitroModulesProxy = {};
    expect(isNitroReady()).toBe(true);
    expect(turboGet).not.toHaveBeenCalled();
  });

  it("installs through the TurboModule and caches the answer", () => {
    const install = jest.fn(() => {
      g.NitroModulesProxy = {};
      return undefined;
    });
    nitroModule(install);
    expect(isNitroReady()).toBe(true);
    expect(isNitroReady()).toBe(true);
    expect(install).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
  });

  it("reports the JSI install failure once instead of letting a require crash", () => {
    nitroModule(
      () => "installJSIBindingsWithRuntime: was not called - JSI Bindings could not be installed!",
    );
    expect(isNitroReady()).toBe(false);
    expect(isNitroReady()).toBe(false);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(String(capture.mock.calls[0]?.[0])).toContain("installJSIBindingsWithRuntime");
  });

  it.each([
    ["the TurboModule is missing", () => turboGet.mockReturnValue(null)],
    ["install succeeds without a proxy", () => nitroModule(() => null)],
    [
      "the registry throws",
      () =>
        turboGet.mockImplementation(() => {
          throw new Error("boom");
        }),
    ],
  ])("is not ready when %s", (_name, arrange) => {
    arrange();
    expect(isNitroReady()).toBe(false);
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
