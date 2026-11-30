import { act, render } from "@testing-library/react-native";
import { Text } from "react-native";

import { openNotificationRoute } from "@/lib/notifications/open-notification-route";
import { markFromNotification } from "@/notifications/scheduler";
import { mockRouter } from "@/test-support/mocks/expo-router";

import { NotificationProvider } from "./notification-provider";

/**
 * The native (iOS / Android) OS-notification listeners: taps route to the
 * reminder's screen and foreground deliveries land in the in-app inbox — once
 * per *delivery*, not once per identifier (MOB-Q-9). `notification-provider.test.tsx`
 * loads the provider as web; this suite keeps the platform default (iOS).
 */

type Listener = (payload: unknown) => void;

const mockOs = {
  onResponse: undefined as Listener | undefined,
  onReceived: undefined as Listener | undefined,
  lastResponse: null as unknown,
};
const mockDeliver = jest.fn();

function mockStore<T>(initial: T) {
  return { getState: () => initial, setState: jest.fn(), subscribe: () => () => undefined };
}

jest.mock("expo-notifications", () => ({
  addNotificationReceivedListener: (listener: Listener) => {
    mockOs.onReceived = listener;
    return { remove: jest.fn() };
  },
  addNotificationResponseReceivedListener: (listener: Listener) => {
    mockOs.onResponse = listener;
    return { remove: jest.fn() };
  },
  getLastNotificationResponse: () => mockOs.lastResponse,
  clearLastNotificationResponse: jest.fn(),
}));
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/providers/in-app-notifications-provider", () => ({
  useInAppNotifications: () => ({ deliver: mockDeliver }),
}));
jest.mock("@/hooks/use-auto-qaza", () => ({ useAutoQaza: jest.fn() }));
jest.mock("@/lib/auto-qaza/run", () => ({ runAutoQazaPass: jest.fn(async () => undefined) }));
jest.mock("@/notifications/scheduler", () => ({
  configureNotifications: jest.fn(async () => undefined),
  markFromNotification: jest.fn(),
  snoozeNotification: jest.fn(),
  MARK_ACTION_IDENTIFIER: "markcurrent",
  SNOOZE_ACTION_IDENTIFIER: "snooze",
}));
jest.mock("@/lib/notifications/reschedule", () => ({ requestReminderReschedule: jest.fn() }));
jest.mock("@/features/pin-lock/lib/app-lock-native", () => ({
  isAppLockOnNow: () => mockAppLock(),
}));
const mockAppLock = jest.fn(() => false);
jest.mock("@/lib/notifications/platform", () => ({
  isLocalNotificationSupported: () => true,
  isWeb: false,
}));
jest.mock("@/lib/live-activity", () => ({
  handleLiveActivityPushToken: jest.fn(),
  notifyLiveActivityLifecycle: jest.fn(),
  subscribeLiveActivityPushTokens: () => () => undefined,
  subscribeLiveActivityLifecycle: () => () => undefined,
}));
jest.mock("@/lib/notifications/register-push-token", () => ({
  registerExpoPushTokenWithApi: jest.fn(),
  registerWebPushSubscriptionWithApi: jest.fn(),
}));
jest.mock("@/lib/notifications/open-notification-route", () => ({
  openNotificationRoute: jest.fn(),
}));
jest.mock("@/stores/preferences-store", () => {
  const store = mockStore({
    isReady: true,
    prefs: {
      hasCompletedOnboarding: true,
      notificationPrefs: { masterEnabled: true },
      prayerAlerts: {},
      prayerReminderOffsets: {},
      bedtime: "22:30",
    },
  });
  return { preferencesStore: store, usePreferencesReady: () => true };
});
jest.mock("@/stores/location-store", () => ({
  locationStore: mockStore({ isReady: true, location: { latitude: 0, longitude: 0 } }),
}));
jest.mock("@/stores/tracker-store", () => ({
  trackerStore: mockStore({ isReady: true, qazaCounters: [], roza: { remaining: 0 } }),
}));

const MON_7AM = new Date(2026, 10, 30, 7, 0).getTime();
const TUE_7AM = new Date(2026, 11, 1, 7, 0).getTime();

function osNotification(identifier: string, dateMs: number, route = "/zikr/morning") {
  return {
    // iOS reports `date` in seconds.
    date: dateMs / 1000,
    request: {
      identifier,
      content: { title: "Morning Adhkar", body: "Start your day", data: { route } },
    },
  };
}

function tap(identifier: string, dateMs: number) {
  return {
    actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
    notification: osNotification(identifier, dateMs),
  };
}

async function setup() {
  const view = await render(
    <NotificationProvider>
      <Text>child</Text>
    </NotificationProvider>,
  );
  // The listeners attach after a lazy `import("expo-notifications")`.
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

function respond(payload: unknown) {
  if (!mockOs.onResponse) throw new Error("response listener not attached");
  mockOs.onResponse(payload);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOs.onResponse = undefined;
  mockOs.onReceived = undefined;
  mockOs.lastResponse = null;
});

describe("notification taps (MOB-Q-9)", () => {
  it("opens a daily reminder's screen on day 2 as well as day 1", async () => {
    await setup();

    respond(tap("morningZikr", MON_7AM));
    respond(tap("morningZikr", TUE_7AM));

    expect(openNotificationRoute).toHaveBeenCalledTimes(2);
    expect(openNotificationRoute).toHaveBeenNthCalledWith(2, mockRouter, "/zikr/morning");
  });

  it("handles a replayed cold-start tap only once", async () => {
    mockOs.lastResponse = tap("morningZikr", MON_7AM);
    await setup();
    expect(openNotificationRoute).toHaveBeenCalledTimes(1);

    // The same launch tap, replayed to the live listener.
    respond(tap("morningZikr", MON_7AM));

    expect(openNotificationRoute).toHaveBeenCalledTimes(1);
  });
});

describe('"Mark prayed" action and App Lock (MOB-SEC-15)', () => {
  const markTap = () => ({
    actionIdentifier: "markcurrent",
    notification: osNotification("isha", MON_7AM),
  });
  afterEach(() => mockAppLock.mockReturnValue(false));

  it("queues the mark when App Lock is off", async () => {
    await setup();
    respond(markTap());
    expect(markFromNotification).toHaveBeenCalledTimes(1);
    expect(openNotificationRoute).not.toHaveBeenCalled();
  });

  it("opens the confirm screen behind the PIN instead when App Lock is on", async () => {
    mockAppLock.mockReturnValue(true);
    await setup();
    respond(markTap());
    expect(markFromNotification).not.toHaveBeenCalled();
    expect(openNotificationRoute).toHaveBeenCalledWith(mockRouter, "/mark-current");
  });
});

describe("foreground deliveries → inbox (MOB-Q-9)", () => {
  function receive(identifier: string, dateMs: number) {
    if (!mockOs.onReceived) throw new Error("received listener not attached");
    mockOs.onReceived(osNotification(identifier, dateMs));
  }

  it("adds one inbox row per day for a daily reminder", async () => {
    await setup();

    receive("morningZikr", MON_7AM);
    receive("morningZikr", TUE_7AM);

    const ids = mockDeliver.mock.calls.map(([row]) => (row as { id: string }).id);
    expect(ids).toEqual(["os-morningZikr:2026-11-30", "os-morningZikr:2026-12-01"]);
    expect(mockDeliver).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "reminder", route: "/zikr/morning" }),
    );
  });

  it("keeps a dated reminder's id, so one delivery stays one row", async () => {
    await setup();

    receive("prayer:fajr:2026-11-30", MON_7AM);

    expect(mockDeliver).toHaveBeenCalledWith(
      expect.objectContaining({ id: "os-prayer:fajr:2026-11-30" }),
    );
  });
});
