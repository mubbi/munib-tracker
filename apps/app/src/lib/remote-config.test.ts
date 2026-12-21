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
