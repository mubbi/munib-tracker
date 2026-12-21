import { act, render } from "@testing-library/react-native";
import { AppState } from "react-native";

import { RemoteConfigHost } from "@/components/remote-config/remote-config-host";
import { REMOTE_CONFIG_POLL_MS } from "@/lib/remote-config";
import { captureAppStateListener } from "@/test-support/app-state";
import { usePlatform } from "@/test-support/platform";

const mockRefresh = jest.fn((_options?: { force?: boolean }) => Promise.resolve());
jest.mock("@/lib/remote-config", () => ({
  ...jest.requireActual("@/lib/remote-config"),
  refreshRemoteConfig: (options?: { force?: boolean }) => mockRefresh(options),
}));

const appState = captureAppStateListener();

function setAppState(state: string) {
  Object.defineProperty(AppState, "currentState", { configurable: true, get: () => state });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockRefresh.mockClear();
  setAppState("active");
});

afterEach(() => {
  jest.useRealTimers();
});

// D85: kill switches must reach long-running sessions, not only fresh launches.
describe("RemoteConfigHost", () => {
  it("forces a fetch on launch and re-checks on foreground", async () => {
    await render(<RemoteConfigHost />);
    expect(mockRefresh).toHaveBeenCalledWith({ force: true });

    await act(async () => appState.emit("active"));
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    expect(mockRefresh).toHaveBeenLastCalledWith(undefined);
  });

  it("ignores app-state changes that are not a return to the foreground", async () => {
    await render(<RemoteConfigHost />);
    mockRefresh.mockClear();

    await act(async () => appState.emit("background"));
    await act(async () => appState.emit("inactive"));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("polls while the app stays in the foreground (TV), never in the background", async () => {
    await render(<RemoteConfigHost />);
    mockRefresh.mockClear();

    await act(async () => jest.advanceTimersByTime(REMOTE_CONFIG_POLL_MS));
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    setAppState("background");
    await act(async () => jest.advanceTimersByTime(REMOTE_CONFIG_POLL_MS));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("stops listening and polling on unmount", async () => {
    const { unmount } = await render(<RemoteConfigHost />);
    await act(async () => unmount());
    mockRefresh.mockClear();

    expect(appState.isArmed()).toBe(false);
    await act(async () => jest.advanceTimersByTime(REMOTE_CONFIG_POLL_MS * 2));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    // Jest runs without a DOM: a minimal document with a settable visibility.
    let doc: {
      visibilityState: string;
      addEventListener: jest.Mock;
      removeEventListener: jest.Mock;
    };
    beforeEach(() => {
      doc = {
        visibilityState: "visible",
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      };
      Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
    });
    afterEach(() => {
      delete (globalThis as { document?: unknown }).document;
    });

    it("re-checks when the tab becomes visible and polls only while it is", async () => {
      const { unmount } = await render(<RemoteConfigHost />);
      const onVisibility = doc.addEventListener.mock.calls[0]?.[1] as () => void;
      mockRefresh.mockClear();

      await act(async () => onVisibility());
      expect(mockRefresh).toHaveBeenCalledTimes(1);

      doc.visibilityState = "hidden";
      await act(async () => onVisibility());
      await act(async () => jest.advanceTimersByTime(REMOTE_CONFIG_POLL_MS));
      expect(mockRefresh).toHaveBeenCalledTimes(1);

      doc.visibilityState = "visible";
      await act(async () => jest.advanceTimersByTime(REMOTE_CONFIG_POLL_MS));
      expect(mockRefresh).toHaveBeenCalledTimes(2);

      await act(async () => unmount());
      expect(doc.removeEventListener).toHaveBeenCalledWith("visibilitychange", onVisibility);
    });
  });
});
