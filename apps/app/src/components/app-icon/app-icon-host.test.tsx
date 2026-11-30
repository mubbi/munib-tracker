import { act, render } from "@testing-library/react-native";

import { AppIconHost } from "@/components/app-icon/app-icon-host";
import { isAppIconModuleAvailable, syncAppIcon } from "@/lib/app-icon";
import { runWhenIdle } from "@/lib/run-when-idle";
import { devicePreferencesStore } from "@/stores/device-preferences-store";
import { locationStore } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";
import { captureAppStateListener } from "@/test-support/app-state";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { resetPreferences } from "@/test-support/preferences";

jest.mock("@/lib/app-icon", () => ({
  ...jest.requireActual("@/lib/app-icon"),
  isAppIconModuleAvailable: jest.fn(() => true),
  syncAppIcon: jest.fn(async () => "unchanged"),
}));

const cancels: jest.Mock[] = [];
jest.mock("@/lib/run-when-idle", () => ({
  runWhenIdle: jest.fn((task: () => void) => {
    task();
    const cancel = jest.fn();
    cancels.push(cancel);
    return { cancel };
  }),
}));

const available = jest.mocked(isAppIconModuleAvailable);
const sync = jest.mocked(syncAppIcon);
const idle = jest.mocked(runWhenIdle);

const initialLocation = locationStore.getState().location;
const initialLocationReady = locationStore.getState().isReady;
const initialPrefsReady = preferencesStore.getState().isReady;

function setReady({ prefs = true, device = true, location = true } = {}) {
  preferencesStore.setState({ isReady: prefs });
  devicePreferencesStore.setState({ prefs: { appIcon: "seasonal" }, isReady: device });
  locationStore.setState({
    location: buildStoredLocation({ timeZone: "Asia/Karachi" }),
    isReady: location,
  });
}

let appState: ReturnType<typeof captureAppStateListener>;

beforeEach(async () => {
  jest.clearAllMocks();
  cancels.length = 0;
  available.mockReturnValue(true);
  await resetPreferences();
  appState = captureAppStateListener();
});

afterEach(() => {
  appState.spy.mockRestore();
  preferencesStore.setState({ isReady: initialPrefsReady });
  locationStore.setState({ location: initialLocation, isReady: initialLocationReady });
  devicePreferencesStore.setState({ prefs: {}, isReady: false });
});

describe("AppIconHost", () => {
  it("renders nothing and never syncs without the native module", async () => {
    available.mockReturnValue(false);
    setReady();
    const view = await render(<AppIconHost />);
    expect(view.toJSON()).toBeNull();
    expect(appState.isArmed()).toBe(false);
    expect(sync).not.toHaveBeenCalled();
  });

  it.each([
    ["preferences", { prefs: false }],
    ["device preferences", { device: false }],
    ["location", { location: false }],
  ])("waits for %s to hydrate before syncing", async (_name, notReady) => {
    setReady(notReady);
    await render(<AppIconHost />);
    expect(idle).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it("syncs the chosen icon for the location's time zone once everything is ready", async () => {
    setReady();
    const view = await render(<AppIconHost />);
    expect(view.toJSON()).toBeNull();
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith("seasonal", { timeZone: "Asia/Karachi" });
  });

  it("re-syncs when the app returns to the foreground, not on background", async () => {
    setReady();
    await render(<AppIconHost />);
    await act(async () => appState.emit("background"));
    expect(sync).toHaveBeenCalledTimes(1);
    await act(async () => appState.emit("active"));
    expect(sync).toHaveBeenCalledTimes(2);
    expect(cancels[0]).toHaveBeenCalledTimes(1);
  });

  it("re-syncs when the icon choice changes", async () => {
    setReady();
    await render(<AppIconHost />);
    await act(async () => {
      devicePreferencesStore.setState({ prefs: { appIcon: "classic" } });
    });
    expect(sync).toHaveBeenLastCalledWith("classic", { timeZone: "Asia/Karachi" });
  });

  it("cancels the pending sync and removes the AppState listener on unmount", async () => {
    setReady();
    const view = await render(<AppIconHost />);
    expect(appState.isArmed()).toBe(true);
    await view.unmount();
    expect(appState.isArmed()).toBe(false);
    expect(cancels[0]).toHaveBeenCalledTimes(1);
  });
});
