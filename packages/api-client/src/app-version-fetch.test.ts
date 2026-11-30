import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchAppVersionMeta } from "./app-version-fetch";
import {
  parseAppVersionMeta,
  setAppVersionInfo,
  setVersionMetaCallback,
} from "./app-version-store";
import { getApiInFlightCount, setAppReloadInProgress } from "./cloud-api-gate";
import { setTokenRefresher } from "./mutator";

const BASE = "https://api.munibtracker.app/api/v1";

const META = {
  updateRequired: "soft",
  latestVersion: "2.4.0",
  minSoftVersion: "2.3.0",
  minHardVersion: "2.0.0",
  message: null,
  storeUrl: "https://apps.apple.com/app/id1",
};

function stubFetch(response: Response | Error) {
  const mock = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.stubEnv("EXPO_PUBLIC_API_URL", BASE);
  vi.stubEnv("NEXT_PUBLIC_API_URL", "");
  setAppVersionInfo("2.3.1", "ios");
});

afterEach(() => {
  expect(getApiInFlightCount()).toBe(0);
  setAppReloadInProgress(false);
  setVersionMetaCallback(null);
  setTokenRefresher(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fetchAppVersionMeta", () => {
  it("GETs /version/meta through apiFetch with the app version headers", async () => {
    const fetchMock = stubFetch(json(META));
    await expect(fetchAppVersionMeta("jwt")).resolves.toEqual(META);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/version/meta?version=2.3.1&platform=ios`);
    const headers = init.headers as Record<string, string>;
    expect(headers["X-App-Version"]).toBe("2.3.1");
    expect(headers.Authorization).toBe("Bearer jwt");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("never sends the web cookie-session marker as Bearer", async () => {
    const fetchMock = stubFetch(json(META));
    await fetchAppVersionMeta("cookie");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("rejects a body without a valid updateRequired instead of casting it", async () => {
    stubFetch(json({ latestVersion: "2.4.0" }));
    await expect(fetchAppVersionMeta()).resolves.toBeNull();
  });

  it.each([
    ["a non-2xx", json({ message: "nope" }, 503)],
    ["a network failure", new TypeError("Network request failed")],
    ["an HTML page", new Response("<html/>", { status: 200 })],
  ])("resolves null for %s", async (_label, reply) => {
    stubFetch(reply);
    await expect(fetchAppVersionMeta()).resolves.toBeNull();
  });

  it("does not refresh the session on a 401 (public endpoint)", async () => {
    const refresher = vi.fn(async () => "fresh");
    setTokenRefresher(refresher);
    stubFetch(json({}, 401));
    await expect(fetchAppVersionMeta("stale")).resolves.toBeNull();
    expect(refresher).not.toHaveBeenCalled();
  });

  it("honours the app-reload gate (no request while the runtime tears down)", async () => {
    const fetchMock = stubFetch(json(META));
    setAppReloadInProgress(true);
    await expect(fetchAppVersionMeta()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolves null when a production build has no API URL", async () => {
    vi.stubEnv("EXPO_PUBLIC_API_URL", "");
    vi.stubEnv("NODE_ENV", "production");
    const fetchMock = stubFetch(json(META));
    await expect(fetchAppVersionMeta()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still reports header meta from a failed response", async () => {
    const seen = vi.fn();
    setVersionMetaCallback(seen);
    stubFetch(
      new Response("{}", {
        status: 500,
        headers: { "x-app-update-required": "hard", "x-app-latest-version": "3.0.0" },
      }),
    );
    await expect(fetchAppVersionMeta()).resolves.toBeNull();
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ updateRequired: "hard" }));
  });
});

describe("parseAppVersionMeta", () => {
  it.each([
    null,
    "x",
    [],
    {},
    { updateRequired: "maybe", latestVersion: "1" },
    { updateRequired: "none" },
  ])("rejects %j", (body) => {
    expect(parseAppVersionMeta(body)).toBeNull();
  });

  it("fills missing min versions from latestVersion and normalises blanks to null", () => {
    expect(
      parseAppVersionMeta({ updateRequired: "none", latestVersion: "1.2.0", message: "  " }),
    ).toEqual({
      updateRequired: "none",
      latestVersion: "1.2.0",
      minSoftVersion: "1.2.0",
      minHardVersion: "1.2.0",
      message: null,
      storeUrl: null,
    });
  });
});
