import { act, renderHook } from "@testing-library/react-native";

import {
  deferredOnboardingStore,
  defersOnboarding,
  isOnboardingExemptBot,
  isOnboardingPath,
  isSetupNoticePath,
  normalizeAppPath,
  resetDeferredOnboarding,
  resolveOnboardingAccess,
  useOnboardingAccess,
  useOnboardingPending,
} from "@/lib/onboarding/deferred-onboarding";
import { installBrowser } from "@/test-support/browser";
import { resetExpoRouterMock, setMockPathname } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const GOOGLEBOT_UA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

describe("normalizeAppPath", () => {
  it.each([
    ["", "/"],
    ["/", "/"],
    ["/(tabs)", "/"],
    ["/quran/2/", "/quran/2"],
    ["/circle/join/AB12?ref=share#top", "/circle/join/AB12"],
    ["/(onboarding)/setup", "/setup"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeAppPath(input)).toBe(expected);
  });
});

describe("defersOnboarding", () => {
  it.each(["/", "/(tabs)", "", "/intro", "/intro-location", "/intro-madhhab", "/setup"])(
    "keeps onboarding for %s",
    (path) => {
      expect(defersOnboarding(path)).toBe(false);
    },
  );

  it.each([
    "/circle/join/AB12",
    "/khatm-groups/123",
    "/family",
    "/quran/2",
    "/hadith/bukhari/1",
    "/zakat",
    "/library",
    "/login",
  ])("defers onboarding for a deep link to %s", (path) => {
    expect(defersOnboarding(path)).toBe(true);
  });
});

describe("isSetupNoticePath", () => {
  it("allows regular pages", () => {
    expect(isSetupNoticePath("/circle/join/AB12")).toBe(true);
    expect(isSetupNoticePath("/quran/2")).toBe(true);
  });

  it.each(["/", "/setup", "/login", "/oauth/google", "/oauth2redirect", "/tv-pair"])(
    "stays quiet on %s",
    (path) => {
      expect(isSetupNoticePath(path)).toBe(false);
    },
  );
});

describe("isOnboardingPath", () => {
  it("matches the welcome slides and setup wizard only", () => {
    expect(isOnboardingPath("/intro")).toBe(true);
    expect(isOnboardingPath("/(onboarding)/setup")).toBe(true);
    expect(isOnboardingPath("/")).toBe(false);
    expect(isOnboardingPath("/quran")).toBe(false);
  });
});

describe("resolveOnboardingAccess", () => {
  const base = { completed: false, bot: false, deferred: false, pathname: "/" };

  it("sends a first-time user landing on Home to onboarding", () => {
    expect(resolveOnboardingAccess(base)).toEqual({
      showApp: false,
      deferred: false,
      pending: true,
    });
  });

  it("opens a deep link for a first-time user and defers onboarding", () => {
    expect(resolveOnboardingAccess({ ...base, pathname: "/circle/join/AB12" })).toEqual({
      showApp: true,
      deferred: true,
      pending: true,
    });
  });

  it("keeps the app open on Home once a deep link deferred onboarding this session", () => {
    expect(resolveOnboardingAccess({ ...base, deferred: true })).toEqual({
      showApp: true,
      deferred: true,
      pending: true,
    });
  });

  it("stays on the onboarding screens when nothing was deferred", () => {
    expect(resolveOnboardingAccess({ ...base, pathname: "/intro" }).showApp).toBe(false);
  });

  it("opens everything for onboarded users with nothing pending", () => {
    expect(
      resolveOnboardingAccess({ ...base, completed: true, pathname: "/quran", deferred: true }),
    ).toEqual({ showApp: true, deferred: false, pending: false });
  });

  it("lets crawlers see any page without a pending notice", () => {
    expect(resolveOnboardingAccess({ ...base, bot: true })).toEqual({
      showApp: true,
      deferred: false,
      pending: false,
    });
  });
});

describe("normalizeAppPath edge cases", () => {
  it("treats a missing pathname as Home", () => {
    expect(normalizeAppPath(null)).toBe("/");
    expect(normalizeAppPath(undefined)).toBe("/");
    expect(defersOnboarding(undefined)).toBe(false);
  });
});

describe("isOnboardingExemptBot", () => {
  const onPlatform = usePlatformSwitch();
  let restoreBrowser: () => void = () => {};
  afterEach(() => restoreBrowser());

  it("exempts crawlers on web only", () => {
    restoreBrowser = installBrowser({ userAgent: GOOGLEBOT_UA });
    onPlatform({ OS: "ios" });
    expect(isOnboardingExemptBot()).toBe(false);
    onPlatform({ OS: "web" });
    expect(isOnboardingExemptBot()).toBe(true);
  });
});

describe("onboarding hooks", () => {
  afterEach(async () => {
    resetExpoRouterMock();
    // The hook is still mounted here (RNTL unmounts after this afterEach).
    await act(async () => resetDeferredOnboarding());
    await resetPreferences();
  });

  it("records the deferral when a first-time user opens a deep link", async () => {
    await setPreferences({ hasCompletedOnboarding: false });
    setMockPathname("/circle/join/AB12");
    const { result } = await renderHook(() => useOnboardingAccess());
    expect(result.current).toEqual({ showApp: true, deferred: true, pending: true });
    expect(deferredOnboardingStore.getState().deferred).toBe(true);
  });

  it("keeps the app open on Home for the rest of the session", async () => {
    await setPreferences({ hasCompletedOnboarding: false });
    deferredOnboardingStore.setState({ deferred: true });
    setMockPathname("/");
    const { result } = await renderHook(() => useOnboardingAccess());
    expect(result.current.showApp).toBe(true);
  });

  it("does not record anything on Home or for onboarded users", async () => {
    await setPreferences({ hasCompletedOnboarding: false });
    setMockPathname("/");
    const home = await renderHook(() => useOnboardingAccess());
    expect(home.result.current.showApp).toBe(false);
    expect(deferredOnboardingStore.getState().deferred).toBe(false);

    await setPreferences({ hasCompletedOnboarding: true });
    setMockPathname("/quran/2");
    const done = await renderHook(() => useOnboardingAccess());
    expect(done.result.current).toEqual({ showApp: true, deferred: false, pending: false });
    expect(deferredOnboardingStore.getState().deferred).toBe(false);
  });

  it("useOnboardingPending follows the onboarding flag", async () => {
    await setPreferences({ hasCompletedOnboarding: false });
    const pending = await renderHook(() => useOnboardingPending());
    expect(pending.result.current).toBe(true);

    await setPreferences({ hasCompletedOnboarding: true });
    const done = await renderHook(() => useOnboardingPending());
    expect(done.result.current).toBe(false);
  });
});
