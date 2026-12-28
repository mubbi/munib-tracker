import { STORAGE_KEYS } from "@munib-tracker/theme/types";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import * as SystemUI from "expo-system-ui";
import { Appearance, AppState, useColorScheme } from "react-native";

import { peekStoredColorMode } from "@/lib/boot/cold-start";
import { getResolvedAccent } from "@/lib/boot/resolved-accent";
import { captureAppException } from "@/lib/sentry";
import { MunibThemeProvider, useTheme } from "@/providers/theme-provider";
import { captureAnimationFrames } from "@/test-support/animation-frames";
import { captureAppStateListener } from "@/test-support/app-state";
import { deferred } from "@/test-support/async";
import { usePlatform } from "@/test-support/platform";

const CUSTOM_ACCENT_KEY = "@munib-tracker/custom-accent";

type MockPrefs = {
  colorMode?: string;
  accentColorId?: string;
  customAccent?: string;
  hasCompletedOnboarding?: boolean;
};

const mockPrefsStore = {
  prefs: {} as MockPrefs,
  listeners: new Set<() => void>(),
  load: jest.fn(async () => undefined),
  update: jest.fn(async (_patch: MockPrefs) => undefined),
};

jest.mock("@/stores/preferences-store", () => ({
  preferencesStore: {
    getState: () => ({
      prefs: mockPrefsStore.prefs,
      load: mockPrefsStore.load,
      update: mockPrefsStore.update,
    }),
    subscribe: (listener: () => void) => {
      mockPrefsStore.listeners.add(listener);
      return () => mockPrefsStore.listeners.delete(listener);
    },
  },
}));
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));
jest.mock("@/lib/boot/cold-start", () => ({
  ...jest.requireActual("@/lib/boot/cold-start"),
  peekStoredColorMode: jest.fn(() => null),
}));

let frames: ReturnType<typeof captureAnimationFrames>;
let appState: ReturnType<typeof captureAppStateListener>;

/** Seeds legacy AsyncStorage theme values. */
async function seedStorage(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) await AsyncStorage.setItem(key, value);
  jest.mocked(AsyncStorage.setItem).mockClear();
}

/** Renders `useTheme()` inside the real provider and waits for hydration. */
async function setup({ hydrate = true } = {}) {
  const hook = await renderHook(() => useTheme(), { wrapper: MunibThemeProvider });
  if (hydrate) await waitFor(() => expect(hook.result.current.isReady).toBe(true));
  return hook;
}

/** Pushes a cloud-synced prefs change through the store subscription. */
async function emitPrefs(prefs: MockPrefs) {
  mockPrefsStore.prefs = prefs;
  await act(async () => {
    for (const listener of mockPrefsStore.listeners) listener();
  });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  mockPrefsStore.prefs = {};
  mockPrefsStore.listeners.clear();
  mockPrefsStore.load.mockImplementation(async () => undefined);
  jest.spyOn(Appearance, "setColorScheme").mockImplementation(() => {});
  frames = captureAnimationFrames();
  appState = captureAppStateListener();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("useTheme", () => {
  it("throws outside MunibThemeProvider", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    await expect(renderHook(() => useTheme())).rejects.toThrow(
      "useTheme must be used within MunibThemeProvider",
    );
  });
});

describe("hydration", () => {
  it("reports a failed preferences load instead of rejecting, and still reveals the app", async () => {
    const failure = new Error("storage unavailable");
    mockPrefsStore.load.mockImplementation(async () => {
      throw failure;
    });

    const { result } = await setup();

    expect(result.current.isReady).toBe(true);
    expect(SplashScreen.hideAsync).toHaveBeenCalled();
    await waitFor(() =>
      expect(captureAppException).toHaveBeenCalledWith(failure, {
        tags: { area: "theme", phase: "hydrate" },
      }),
    );
  });

  it("reads again on foreground when storage was locked during a background launch", async () => {
    const appStateRef = AppState as unknown as { currentState: unknown };
    const previous = appStateRef.currentState;
    appStateRef.currentState = "background";
    await seedStorage({ [STORAGE_KEYS.colorMode]: "light" });
    const locked = new Error("Failed to get values for keys");
    // The three theme keys are read together, before preferences load.
    for (let i = 0; i < 3; i += 1) jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(locked);

    const { result } = await setup();
    expect(mockPrefsStore.load).not.toHaveBeenCalled();

    appStateRef.currentState = "active";
    await act(async () => appState.emit("active"));
    await waitFor(() => expect(result.current.colorMode).toBe("light"));
    expect(mockPrefsStore.load).toHaveBeenCalledTimes(1);
    expect(captureAppException).not.toHaveBeenCalled();
    appStateRef.currentState = previous;
  });

  it("defaults a fresh install to the system mode with forest and hides the splash", async () => {
    const { result } = await setup();

    expect(result.current).toMatchObject({
      colorMode: "system",
      accentColorId: "forest",
      customAccent: null,
    });
    expect(SplashScreen.hideAsync).toHaveBeenCalled();
  });

  it("applies a peeked web color mode before hydration", async () => {
    jest.mocked(peekStoredColorMode).mockReturnValueOnce("light");
    mockPrefsStore.load.mockImplementation(() => new Promise(() => {}));

    const { result } = await setup({ hydrate: false });

    expect(result.current.colorMode).toBe("light");
    expect(Appearance.setColorScheme).toHaveBeenCalledWith("light");
  });

  it("prefers the synced preferences over local storage without migrating", async () => {
    await seedStorage({ [STORAGE_KEYS.colorMode]: "dark", [STORAGE_KEYS.accent]: "pink" });
    mockPrefsStore.prefs = { colorMode: "light", accentColorId: "lime", customAccent: "#112233" };

    const { result } = await setup();

    expect(result.current).toMatchObject({
      colorMode: "light",
      accentColorId: "lime",
      customAccent: "#112233",
    });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(CUSTOM_ACCENT_KEY, "#112233");
    expect(mockPrefsStore.update).not.toHaveBeenCalled();
  });

  it("migrates a legacy local theme into the synced preferences", async () => {
    await seedStorage({
      [STORAGE_KEYS.colorMode]: "system",
      [STORAGE_KEYS.accent]: "pink",
      [CUSTOM_ACCENT_KEY]: "#ABCDEF",
    });

    const { result } = await setup();

    expect(result.current.colorMode).toBe("system");
    expect(Appearance.setColorScheme).toHaveBeenCalledWith("auto");
    expect(mockPrefsStore.update).toHaveBeenCalledWith({
      colorMode: "system",
      accentColorId: "pink",
      customAccent: "#abcdef",
    });
  });

  it("falls back to defaults for invalid stored values", async () => {
    await seedStorage({
      [STORAGE_KEYS.colorMode]: "sepia",
      [STORAGE_KEYS.accent]: "nope",
      [CUSTOM_ACCENT_KEY]: "not-a-color",
    });
    mockPrefsStore.prefs = { customAccent: "also-bad" };

    const { result } = await setup();

    expect(result.current).toMatchObject({
      colorMode: "dark",
      accentColorId: "forest",
      customAccent: null,
    });
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(CUSTOM_ACCENT_KEY);
  });

  it("becomes ready after the startup timeout when hydration stalls", async () => {
    jest.useFakeTimers();
    mockPrefsStore.load.mockImplementation(() => new Promise(() => {}));
    const { result } = await setup({ hydrate: false });
    expect(result.current.isReady).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    expect(result.current.isReady).toBe(true);
    expect(SplashScreen.hideAsync).toHaveBeenCalled();
  });

  it("ignores a hydration that finishes after unmount", async () => {
    const load = deferred<undefined>();
    mockPrefsStore.load.mockImplementation(() => load.promise);
    const { unmount } = await setup({ hydrate: false });

    await act(async () => unmount());
    await act(async () => load.resolve(undefined));

    expect(SplashScreen.hideAsync).not.toHaveBeenCalled();
    expect(mockPrefsStore.update).not.toHaveBeenCalled();
  });
});

describe("first-run colour mode (D-UX2)", () => {
  it.each([
    ["dark", "dark"],
    ["light", "light"],
  ] as const)("empty storage follows the OS scheme %s", async (os, scheme) => {
    await jest.mocked(useColorScheme).withImplementation(
      () => os,
      async () => {
        const { result } = await setup();
        expect(result.current).toMatchObject({ colorMode: "system", scheme });
      },
    );
    expect(Appearance.setColorScheme).toHaveBeenCalledWith("auto");
    // Nothing to migrate: a fresh device must not stamp the synced blob.
    expect(mockPrefsStore.update).not.toHaveBeenCalled();
  });

  it("keeps an onboarded user with no stored mode on dark and writes it back once", async () => {
    mockPrefsStore.prefs = { hasCompletedOnboarding: true };

    await jest.mocked(useColorScheme).withImplementation(
      () => "light",
      async () => {
        const { result } = await setup();
        expect(result.current).toMatchObject({ colorMode: "dark", scheme: "dark" });
      },
    );
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(STORAGE_KEYS.colorMode, "dark");
    expect(mockPrefsStore.update).toHaveBeenCalledWith(
      expect.objectContaining({ colorMode: "dark" }),
    );
  });

  it("treats a stored accent without a mode as an existing install", async () => {
    await seedStorage({ [STORAGE_KEYS.accent]: "pink" });

    const { result } = await setup();

    expect(result.current).toMatchObject({ colorMode: "dark", accentColorId: "pink" });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(STORAGE_KEYS.colorMode, "dark");
  });

  it.each(["light", "dark", "system"] as const)(
    "leaves a stored %s mode untouched",
    async (mode) => {
      await seedStorage({ [STORAGE_KEYS.colorMode]: mode });
      mockPrefsStore.prefs = { hasCompletedOnboarding: true };

      const { result } = await setup();

      expect(result.current.colorMode).toBe(mode);
      expect(AsyncStorage.setItem).toHaveBeenCalledWith(STORAGE_KEYS.colorMode, mode);
      expect(AsyncStorage.setItem).not.toHaveBeenCalledWith(
        STORAGE_KEYS.colorMode,
        expect.not.stringMatching(new RegExp(`^${mode}$`)),
      );
    },
  );

  it("publishes the hydrated accent to the provider-less mirror", async () => {
    mockPrefsStore.prefs = { accentColorId: "rose", customAccent: "#123456" };
    await setup();
    expect(getResolvedAccent()).toEqual({ accentColorId: "rose", customAccent: "#123456" });
  });
});

describe("system color mode", () => {
  it.each([
    ["dark", "dark"],
    ["light", "light"],
    [null, "light"],
  ] as const)("resolves the OS scheme %s to %s", async (os, scheme) => {
    mockPrefsStore.prefs = { colorMode: "system" };

    // react-native's Jest preset stubs `useColorScheme`; scope the override to this test.
    await jest.mocked(useColorScheme).withImplementation(
      () => os,
      async () => {
        const { result } = await setup();
        expect(result.current.scheme).toBe(scheme);
      },
    );
  });
});

describe("setters", () => {
  it("setColorMode persists locally and to prefs, then syncs native appearance next frame", async () => {
    const { result } = await setup();
    jest.mocked(Appearance.setColorScheme).mockClear();

    await act(async () => result.current.setColorMode("system"));

    expect(result.current.colorMode).toBe("system");
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(STORAGE_KEYS.colorMode, "system");
    expect(mockPrefsStore.update).toHaveBeenLastCalledWith({
      colorMode: "system",
      accentColorId: "forest",
      customAccent: "",
    });
    expect(Appearance.setColorScheme).not.toHaveBeenCalled();

    await frames.flush(16);

    expect(Appearance.setColorScheme).toHaveBeenCalledWith("auto");
  });

  it("setColorMode cancels a still-pending appearance frame", async () => {
    const { result } = await setup();

    await act(async () => result.current.setColorMode("light"));
    await act(async () => result.current.setColorMode("dark"));

    expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
  });

  it("setAccentColor switches preset and clears a custom accent", async () => {
    mockPrefsStore.prefs = { customAccent: "#112233" };
    const { result } = await setup();

    await act(async () => result.current.setAccentColor("pink"));

    expect(result.current).toMatchObject({ accentColorId: "pink", customAccent: null });
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(CUSTOM_ACCENT_KEY);
  });

  it.each([
    ["#ABC", "#aabbcc"],
    [null, null],
  ])("setCustomAccent(%s) stores %s", async (input, stored) => {
    const { result } = await setup();

    await act(async () => result.current.setCustomAccent(input));

    expect(result.current.customAccent).toBe(stored);
    expect(mockPrefsStore.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ customAccent: stored ?? "" }),
    );
  });

  it("derives accent colors from a custom accent in light mode", async () => {
    mockPrefsStore.prefs = { colorMode: "light", customAccent: "#336699" };
    const { result } = await setup();
    expect(result.current.colors.accent).toMatch(/^#/);
  });
});

describe("cloud-synced prefs", () => {
  it("applies remote color mode, accent and custom accent", async () => {
    const { result } = await setup();

    await emitPrefs({ colorMode: "light", accentColorId: "pink", customAccent: "#123456" });
    await frames.flush(16);

    expect(result.current).toMatchObject({
      colorMode: "light",
      accentColorId: "pink",
      customAccent: "#123456",
    });
    expect(Appearance.setColorScheme).toHaveBeenLastCalledWith("light");
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(STORAGE_KEYS.accent, "pink");
  });

  it("removes a remotely cleared custom accent", async () => {
    mockPrefsStore.prefs = { customAccent: "#123456" };
    const { result } = await setup();
    jest.mocked(AsyncStorage.removeItem).mockClear();

    await emitPrefs({ customAccent: "" });

    expect(result.current.customAccent).toBeNull();
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(CUSTOM_ACCENT_KEY);
  });

  it("ignores updates that match the current theme", async () => {
    mockPrefsStore.prefs = { colorMode: "dark", accentColorId: "forest" };
    await setup();
    jest.mocked(AsyncStorage.setItem).mockClear();

    await emitPrefs({ colorMode: "dark", accentColorId: "forest", customAccent: "zzz" });

    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(frames.frames).toHaveLength(0);
  });
});

describe("system UI background", () => {
  // react-native's Jest preset stubs `AppState.currentState` with a mock function.
  const appStateRef = AppState as unknown as { currentState: unknown };
  const originalState = appStateRef.currentState;

  function setCurrentState(state: string) {
    appStateRef.currentState = state;
  }

  afterEach(() => {
    appStateRef.currentState = originalState;
  });

  it("applies the background while active and again on every foreground", async () => {
    setCurrentState("active");
    await setup();
    expect(SystemUI.setBackgroundColorAsync).toHaveBeenCalled();
    jest.mocked(SystemUI.setBackgroundColorAsync).mockClear();

    appState.emit("background");
    expect(SystemUI.setBackgroundColorAsync).not.toHaveBeenCalled();

    appState.emit("active");
    expect(SystemUI.setBackgroundColorAsync).toHaveBeenCalledTimes(1);
  });

  it("skips the initial apply while backgrounded", async () => {
    setCurrentState("background");
    await setup();
    expect(SystemUI.setBackgroundColorAsync).not.toHaveBeenCalled();
  });
});

describe("web CSS variables", () => {
  usePlatform({ OS: "web" });
  const setProperty = jest.fn();

  beforeEach(() => {
    setProperty.mockClear();
    (globalThis as { document?: unknown }).document = {
      documentElement: { style: { setProperty } },
    };
  });

  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  /** The last value the provider wrote for a `:root` custom property. */
  function lastValue(name: string) {
    return setProperty.mock.calls.filter(([n]) => n === name).at(-1)?.[1];
  }

  it("publishes the focus ring, halo, background and foreground on :root", async () => {
    const { result } = await setup();
    expect(lastValue("--munib-focus")).toBe(result.current.tokens.focusRing);
    expect(lastValue("--munib-focus-halo")).toBe(result.current.colors.background);
    expect(lastValue("--munib-bg")).toBe(result.current.colors.background);
    expect(lastValue("--munib-fg")).toBe(result.current.colors.foreground);
  });

  it.each(["amber", "lime"] as const)(
    "changing the accent to %s updates --munib-focus to tokens.focusRing",
    async (accent) => {
      const { result } = await setup();
      const before = lastValue("--munib-focus");

      await act(async () => result.current.setAccentColor(accent));

      expect(lastValue("--munib-focus")).toBe(result.current.tokens.focusRing);
      expect(lastValue("--munib-focus")).not.toBe(before);
    },
  );

  it("follows a colour-mode switch", async () => {
    const { result } = await setup();
    await act(async () => result.current.setColorMode("dark"));
    expect(lastValue("--munib-focus")).toBe(result.current.tokens.focusRing);
    expect(lastValue("--munib-bg")).toBe(result.current.colors.background);
  });
});

describe("unmount", () => {
  it("cancels a pending appearance frame", async () => {
    const { result, unmount } = await setup();
    await act(async () => result.current.setColorMode("light"));
    jest.mocked(cancelAnimationFrame).mockClear();

    await act(async () => unmount());

    expect(cancelAnimationFrame).toHaveBeenCalled();
  });
});
