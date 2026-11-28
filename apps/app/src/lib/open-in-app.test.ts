import {
  OFFICIAL_ANDROID_PLAY_STORE_URL,
  OFFICIAL_IOS_APP_STORE_URL,
} from "@munib-tracker/shared/constants";

import { APP_HTTPS_ORIGIN } from "@/lib/app-links";
import { pathFromInstallReferrer } from "@/lib/deferred-invite";
import {
  androidIntentUrl,
  detectMobileWebOs,
  IOS_APP_OPEN_TIMEOUT_MS,
  nativeAppCandidateOs,
  type OpenInAppEnv,
  openInNativeApp,
  playStoreUrlWithLink,
} from "@/lib/open-in-app";
import { installBrowser } from "@/test-support/browser";
import { usePlatformSwitch } from "@/test-support/platform";

const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

describe("detectMobileWebOs", () => {
  it("finds Android and iOS, including iPadOS's desktop UA", () => {
    expect(detectMobileWebOs({ userAgent: ANDROID_UA })).toBe("android");
    expect(detectMobileWebOs({ userAgent: IPHONE_UA })).toBe("ios");
    expect(detectMobileWebOs({ userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 5 })).toBe(
      "ios",
    );
  });

  it("treats missing browser hints as desktop", () => {
    expect(detectMobileWebOs({})).toBeNull();
    expect(detectMobileWebOs({ platform: "MacIntel" })).toBeNull();
  });

  it("leaves desktop browsers alone", () => {
    expect(detectMobileWebOs({ userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 0 })).toBe(
      null,
    );
    expect(detectMobileWebOs({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe(
      null,
    );
  });
});

describe("androidIntentUrl", () => {
  it("targets our package via the app scheme and falls back to the given URL", () => {
    const url = androidIntentUrl("/circle/join/ABCDEFGH23", OFFICIAL_ANDROID_PLAY_STORE_URL);
    expect(url).toBe(
      "intent://circle/join/ABCDEFGH23#Intent;scheme=munib-tracker;package=app.munibtracker;" +
        `S.browser_fallback_url=${encodeURIComponent(OFFICIAL_ANDROID_PLAY_STORE_URL)};end`,
    );
  });

  it("keeps the query string", () => {
    expect(androidIntentUrl("/tv-pair?code=AB12", "https://x.test")).toMatch(
      /^intent:\/\/tv-pair\?code=AB12#Intent;/,
    );
  });
});

function fakeEnv() {
  const navigate = jest.fn();
  const copyText = jest.fn();
  let hideListener: (() => void) | null = null;
  let timer: (() => void) | null = null;
  let hidden = false;
  const env: OpenInAppEnv = {
    navigate,
    copyText,
    isHidden: () => hidden,
    onHide: (listener) => {
      hideListener = listener;
      return () => {
        hideListener = null;
      };
    },
    setTimer: (fn, ms) => {
      expect(ms).toBe(IOS_APP_OPEN_TIMEOUT_MS);
      timer = fn;
      return 1;
    },
    clearTimer: () => {
      timer = null;
    },
  };
  return {
    env,
    navigate,
    copyText,
    appOpened: () => {
      hidden = true;
      hideListener?.();
    },
    elapse: () => timer?.(),
  };
}

describe("openInNativeApp", () => {
  it("Android: one intent hand-off whose Play fallback carries the link", () => {
    const { env, navigate, copyText } = fakeEnv();
    openInNativeApp("/kids/link?token=mtl_abc", "android", env);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0][0]).toBe(
      androidIntentUrl(
        "/kids/link?token=mtl_abc",
        playStoreUrlWithLink("/kids/link?token=mtl_abc"),
      ),
    );
    expect(copyText).not.toHaveBeenCalled();
  });

  it("puts the path in the Play referrer the installed app reads back", () => {
    const url = playStoreUrlWithLink("/circle/join/ABCDEFGH23");
    expect(url.startsWith(`${OFFICIAL_ANDROID_PLAY_STORE_URL}&referrer=`)).toBe(true);
    // Play hands the app the decoded `referrer` value.
    const referrer = decodeURIComponent(url.split("&referrer=")[1]);
    expect(pathFromInstallReferrer(referrer)).toBe("/circle/join/ABCDEFGH23");
  });

  it("iOS: copies the link, opens the app scheme and stays put once the app takes over", () => {
    const { env, navigate, copyText, appOpened, elapse } = fakeEnv();
    openInNativeApp("/circle/join/ABCDEFGH23", "ios", env);
    expect(copyText).toHaveBeenCalledWith(`${APP_HTTPS_ORIGIN}/circle/join/ABCDEFGH23`);
    expect(navigate).toHaveBeenCalledWith("munib-tracker://circle/join/ABCDEFGH23");
    appOpened();
    elapse();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("iOS: goes to the App Store when nothing opened", () => {
    const { env, navigate, elapse } = fakeEnv();
    openInNativeApp("/circle/join/ABCDEFGH23", "ios", env);
    elapse();
    expect(navigate).toHaveBeenLastCalledWith(OFFICIAL_IOS_APP_STORE_URL);
  });
});

describe("nativeAppCandidateOs", () => {
  const onPlatform = usePlatformSwitch();
  let restoreBrowser: () => void = () => {};
  afterEach(() => restoreBrowser());

  it("is null on native", () => {
    onPlatform({ OS: "ios" });
    expect(nativeAppCandidateOs()).toBeNull();
  });

  it("finds the phone OS in a mobile browser tab", () => {
    onPlatform({ OS: "web" });
    restoreBrowser = installBrowser({ userAgent: ANDROID_UA });
    expect(nativeAppCandidateOs()).toBe("android");
  });

  it("is null in an installed PWA and on desktop", () => {
    onPlatform({ OS: "web" });
    restoreBrowser = installBrowser({ userAgent: IPHONE_UA, standalone: true });
    expect(nativeAppCandidateOs()).toBeNull();
    restoreBrowser();
    restoreBrowser = installBrowser({ userAgent: MAC_UA, platform: "MacIntel" });
    expect(nativeAppCandidateOs()).toBeNull();
  });
});

describe("openInNativeApp with the browser env", () => {
  let restoreBrowser: () => void = () => {};
  const listeners = new Map<string, Set<() => void>>();
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (type: string, fn: () => void) => {
      if (!listeners.has(`doc:${type}`)) listeners.set(`doc:${type}`, new Set());
      listeners.get(`doc:${type}`)?.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => listeners.get(`doc:${type}`)?.delete(fn),
  };
  const fire = (key: string) => {
    for (const fn of [...(listeners.get(key) ?? [])]) fn();
  };
  const assign = jest.fn();
  const writeText = jest.fn(() => Promise.reject(new Error("denied")));

  beforeEach(() => {
    jest.useFakeTimers();
    listeners.clear();
    doc.visibilityState = "visible";
    assign.mockClear();
    writeText.mockClear();
    restoreBrowser = installBrowser({
      userAgent: IPHONE_UA,
      navigator: { clipboard: { writeText } },
      window: {
        document: doc,
        location: { assign },
        addEventListener: (type: string, fn: () => void) => {
          if (!listeners.has(`win:${type}`)) listeners.set(`win:${type}`, new Set());
          listeners.get(`win:${type}`)?.add(fn);
        },
        removeEventListener: (type: string, fn: () => void) =>
          listeners.get(`win:${type}`)?.delete(fn),
      },
    });
  });
  afterEach(() => {
    restoreBrowser();
    jest.useRealTimers();
  });

  it("Android: navigates the window to the intent URL", () => {
    openInNativeApp("/circle/join/ABCDEFGH23", "android");
    expect(assign).toHaveBeenCalledWith(
      androidIntentUrl("/circle/join/ABCDEFGH23", playStoreUrlWithLink("/circle/join/ABCDEFGH23")),
    );
  });

  it("iOS: falls back to the App Store while the page stays visible", async () => {
    openInNativeApp("/circle/join/ABCDEFGH23", "ios");
    // A rejected clipboard write is swallowed.
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(`${APP_HTTPS_ORIGIN}/circle/join/ABCDEFGH23`);
    expect(assign).toHaveBeenLastCalledWith("munib-tracker://circle/join/ABCDEFGH23");
    // A visibility change that isn't a hide keeps the fallback armed.
    fire("doc:visibilitychange");
    jest.advanceTimersByTime(IOS_APP_OPEN_TIMEOUT_MS);
    expect(assign).toHaveBeenLastCalledWith(OFFICIAL_IOS_APP_STORE_URL);
    expect(listeners.get("doc:visibilitychange")?.size ?? 0).toBe(0);
    expect(listeners.get("win:pagehide")?.size ?? 0).toBe(0);
  });

  it("iOS: drops the fallback once the app hides the page", () => {
    openInNativeApp("/circle/join/ABCDEFGH23", "ios");
    doc.visibilityState = "hidden";
    fire("doc:visibilitychange");
    jest.advanceTimersByTime(IOS_APP_OPEN_TIMEOUT_MS);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("iOS: pagehide also counts as the app taking over", () => {
    openInNativeApp("/circle/join/ABCDEFGH23", "ios");
    fire("win:pagehide");
    jest.advanceTimersByTime(IOS_APP_OPEN_TIMEOUT_MS);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("iOS: no fallback when the page is already hidden at timeout", () => {
    openInNativeApp("/circle/join/ABCDEFGH23", "ios");
    doc.visibilityState = "hidden";
    jest.advanceTimersByTime(IOS_APP_OPEN_TIMEOUT_MS);
    expect(assign).toHaveBeenCalledTimes(1);
  });
});
