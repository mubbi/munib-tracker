import { defaultRemoteConfig } from "@munib-tracker/shared/remote-config";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "@testing-library/react-native";

import {
  __resetRemoteConfigForTests,
  dismissRemoteBanner,
  hydrateRemoteConfig,
  isFeatureSwitchOn,
  REMOTE_BANNER_DISMISSED_KEY,
  REMOTE_CONFIG_STORAGE_KEY,
  refreshRemoteConfig,
  remoteConfigStore,
  useFeatureSwitch,
  useRemoteBanner,
} from "@/lib/remote-config";
import { fakeResponse, mockFetch } from "@/test-support/fetch";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderHookWithTheme } from "@/test-support/render";

// `@/lib/remote-config` is preloaded with the preferences-store graph (sync
// engine), so a per-file api-client mock never reaches it: mock `fetch` instead.
const BANNER = { id: "b1", message: "Sync is slow today", severity: "warning", platforms: null };

/** Answers the next requests with these bodies (an Error = network failure). */
function serve(...bodies: unknown[]): jest.Mock {
  return mockFetch(...bodies.map((body) => (body instanceof Error ? body : fakeResponse(body))));
}

function serverBody(overrides: { switches?: Record<string, boolean>; banner?: unknown } = {}) {
  return {
    switches: { ...defaultRemoteConfig().switches, ...overrides.switches },
    banner: overrides.banner ?? null,
  };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetRemoteConfigForTests();
});

describe("refreshRemoteConfig", () => {
  it("fetches the public endpoint without session refresh and applies the switches", async () => {
    const fetchMock = serve(serverBody({ switches: { masjid_finder: false } }));
    await refreshRemoteConfig({ force: true });
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/remote-config$/);
    expect(isFeatureSwitchOn("masjid_finder")).toBe(false);
    expect(isFeatureSwitchOn("cloud_sync_upload")).toBe(true);
  });

  it("persists the last good copy so the next launch starts from it", async () => {
    serve(serverBody({ switches: { nearby_join: false } }));
    await refreshRemoteConfig({ force: true });
    expect(
      JSON.parse((await AsyncStorage.getItem(REMOTE_CONFIG_STORAGE_KEY)) as string).switches
        .nearby_join,
    ).toBe(false);

    __resetRemoteConfigForTests();
    await hydrateRemoteConfig();
    expect(isFeatureSwitchOn("nearby_join")).toBe(false);
  });

  it("keeps the loaded config when the request fails (offline / older API)", async () => {
    serve(serverBody({ switches: { oauth_apple: false } }), new Error("offline"));
    await refreshRemoteConfig({ force: true });
    await refreshRemoteConfig({ force: true });
    expect(isFeatureSwitchOn("oauth_apple")).toBe(false);
  });

  it("fails open to every switch on for a malformed body", async () => {
    serve(serverBody({ switches: { masjid_finder: false } }), { switches: "nope", banner: 5 });
    await refreshRemoteConfig({ force: true });
    expect(isFeatureSwitchOn("masjid_finder")).toBe(false);
    await refreshRemoteConfig({ force: true });
    expect(remoteConfigStore.getState().config).toEqual(defaultRemoteConfig());
  });

  it("shares one request between concurrent callers", async () => {
    const fetchMock = serve(serverBody({ switches: { nearby_join: false } }));
    const first = refreshRemoteConfig({ force: true });
    const second = refreshRemoteConfig({ force: true });
    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isFeatureSwitchOn("nearby_join")).toBe(false);
  });

  it("throttles foreground refreshes to the cache window", async () => {
    const fetchMock = serve(serverBody());
    await refreshRemoteConfig({ force: true });
    await refreshRemoteConfig();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not let a stored copy overwrite a fresher server copy", async () => {
    await AsyncStorage.setItem(
      REMOTE_CONFIG_STORAGE_KEY,
      JSON.stringify(serverBody({ switches: { masjid_finder: false } })),
    );
    serve(serverBody());
    // The fetch runs (and lands) before anyone hydrates explicitly.
    await refreshRemoteConfig({ force: true });
    await hydrateRemoteConfig();
    expect(isFeatureSwitchOn("masjid_finder")).toBe(true);
  });
});

describe("hydrateRemoteConfig", () => {
  it("restores the stored config and the dismissed banner once per launch", async () => {
    await AsyncStorage.setItem(
      REMOTE_CONFIG_STORAGE_KEY,
      JSON.stringify(serverBody({ switches: { oauth_google: false } })),
    );
    await AsyncStorage.setItem(REMOTE_BANNER_DISMISSED_KEY, "b1");
    await hydrateRemoteConfig();
    expect(isFeatureSwitchOn("oauth_google")).toBe(false);
    expect(remoteConfigStore.getState().dismissedBannerId).toBe("b1");

    // Later storage writes don't re-apply mid-launch: the first hydration is shared.
    await AsyncStorage.setItem(REMOTE_CONFIG_STORAGE_KEY, JSON.stringify(serverBody()));
    await hydrateRemoteConfig();
    expect(isFeatureSwitchOn("oauth_google")).toBe(false);
  });

  it.each([
    ["corrupt JSON", "{not json"],
    ["an empty value", ""],
  ])("keeps the fail-open defaults for %s", async (_label, raw) => {
    await AsyncStorage.setItem(REMOTE_CONFIG_STORAGE_KEY, raw);
    await hydrateRemoteConfig();
    expect(remoteConfigStore.getState()).toEqual({
      config: defaultRemoteConfig(),
      dismissedBannerId: null,
    });
  });

  it("never throws when storage is unreadable", async () => {
    await AsyncStorage.setItem(REMOTE_BANNER_DISMISSED_KEY, "b1");
    // Both reads (config + dismissal) fail.
    jest
      .spyOn(AsyncStorage, "getItem")
      .mockRejectedValueOnce(new Error("locked"))
      .mockRejectedValueOnce(new Error("locked"));
    await expect(hydrateRemoteConfig()).resolves.toBeUndefined();
    expect(remoteConfigStore.getState()).toEqual({
      config: defaultRemoteConfig(),
      dismissedBannerId: null,
    });
  });
});

describe("hooks", () => {
  const onPlatform = usePlatformSwitch();

  it("useFeatureSwitch follows the store", async () => {
    const { result } = await renderHookWithTheme(() => useFeatureSwitch("cloud_sync_upload"));
    expect(result.current).toBe(true);
    serve(serverBody({ switches: { cloud_sync_upload: false } }));
    await act(() => refreshRemoteConfig({ force: true }));
    expect(result.current).toBe(false);
  });

  it("shows the banner until it is dismissed, and a new banner again", async () => {
    serve(serverBody({ banner: BANNER }), serverBody({ banner: { ...BANNER, id: "b2" } }));
    await refreshRemoteConfig({ force: true });
    const { result } = await renderHookWithTheme(() => useRemoteBanner());
    expect(result.current?.message).toBe("Sync is slow today");

    await act(async () => dismissRemoteBanner("b1"));
    expect(result.current).toBeNull();
    expect(await AsyncStorage.getItem(REMOTE_BANNER_DISMISSED_KEY)).toBe("b1");

    await act(() => refreshRemoteConfig({ force: true }));
    expect(result.current?.id).toBe("b2");
  });

  it("only shows a platform-filtered banner on its platforms", async () => {
    serve(serverBody({ banner: { ...BANNER, platforms: ["tvos"] } }));
    await refreshRemoteConfig({ force: true });

    onPlatform({ OS: "ios" });
    const phone = await renderHookWithTheme(() => useRemoteBanner());
    expect(phone.result.current).toBeNull();

    onPlatform({ OS: "ios", isTV: true });
    const tv = await renderHookWithTheme(() => useRemoteBanner());
    expect(tv.result.current?.id).toBe("b1");
  });
});
