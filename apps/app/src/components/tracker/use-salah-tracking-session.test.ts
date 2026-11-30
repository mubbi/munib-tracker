import { act } from "@testing-library/react-native";

import i18n from "@/i18n";
import { buildWidgetSnapshot } from "@/lib/appSurfaces/widgets/buildWidgetSnapshot";
import { triggerHaptic } from "@/lib/haptics";
import {
  getExpoPushToken,
  registerWebPushSubscriptionWithApi,
} from "@/lib/notifications/register-push-token";
import { createSalahTrackingSession, endSalahTrackingSession } from "@/lib/salah-phase";
import {
  endSurfacePushRegistration,
  registerSurfacePushSchedule,
} from "@/lib/surface-push/register";
import { lastCallArgs } from "@/test-support/mock-calls";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { setPlatform } from "@/test-support/platform";
import { renderHookWithTheme } from "@/test-support/render";

import { useSalahTrackingSession } from "./use-salah-tracking-session";

jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const mockState = {
  prefs: {} as Record<string, unknown>,
  location: { latitude: 21.4, longitude: 39.8 } as unknown,
  locationStatus: "granted" as string,
};
const mockUpdate = jest.fn(async (_patch: Record<string, unknown>) => undefined);

jest.mock("@/stores/preferences-store", () => ({
  ...jest.requireActual("@/stores/preferences-store"),
  usePreferences: () => mockState.prefs,
  usePreferencesActions: () => ({ update: mockUpdate }),
}));
jest.mock("@/stores/location-store", () => ({
  useLocation: () => mockState.location,
  useLocationStatus: () => mockState.locationStatus,
}));
jest.mock("@/stores/khatm-store", () => ({
  useKhatm: () => ({ plan: null, ayahsRead: 12 }),
}));
jest.mock("@/stores/tracker-store", () => ({
  useDailySummary: () => ({
    salahCompleted: 2,
    salahTotal: 5,
    streakDays: 4,
    qazaRemaining: 10,
    qazaCompletedToday: 1,
    qazaTargetToday: 3,
  }),
  useTodayPrayers: () => ({ status: { fajr: "on_time" } }),
}));
jest.mock("@/lib/appSurfaces/widgets/buildWidgetSnapshot", () => ({
  buildWidgetSnapshot: jest.fn(),
}));
jest.mock("@/lib/salah-phase", () => ({
  createSalahTrackingSession: jest.fn(() => ({ id: "session-new", status: "active" })),
  endSalahTrackingSession: jest.fn((session: object, reason: string) => ({
    ...session,
    status: reason,
  })),
}));
jest.mock("@/lib/notifications/register-push-token", () => ({
  getExpoPushToken: jest.fn(),
  registerWebPushSubscriptionWithApi: jest.fn(),
}));
jest.mock("@/lib/surface-push/register", () => ({
  endSurfacePushRegistration: jest.fn(async () => undefined),
  registerSurfacePushSchedule: jest.fn(async () => undefined),
}));

const mockedSnapshot = jest.mocked(buildWidgetSnapshot);
const mockedWebPush = jest.mocked(registerWebPushSubscriptionWithApi);
const mockedExpoToken = jest.mocked(getExpoPushToken);
const mockedSchedule = jest.mocked(registerSurfacePushSchedule);

const SNAPSHOT = { locationDenied: false, date: "2026-11-30" };

async function setup() {
  const view = await renderHookWithTheme(() => useSalahTrackingSession());
  return view.result;
}

/** Lets the fire-and-forget remote registration promise chain settle. */
async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

let restorePlatform: () => void = () => {};

beforeEach(() => {
  jest.clearAllMocks();
  resetAuthMock();
  resetToastMock();
  mockState.prefs = { timeFormat: "24", defaultCalendar: "gregorian" };
  mockState.location = { latitude: 21.4, longitude: 39.8 };
  mockState.locationStatus = "granted";
  mockedSnapshot.mockReturnValue(SNAPSHOT as never);
  restorePlatform = setPlatform({ OS: "ios", isTV: false });
});

afterEach(() => restorePlatform());

describe("useSalahTrackingSession — active flag", () => {
  it.each([
    ["no session", undefined, false],
    ["an active session", { status: "active", dismissed: false }, true],
    ["a dismissed active session", { status: "active", dismissed: true }, false],
    ["an ended session", { status: "ended", dismissed: false }, false],
  ])("is %s → %s", async (_label, session, expected) => {
    mockState.prefs = { ...mockState.prefs, salahTrackingSession: session };
    const result = await setup();
    expect(result.current.active).toBe(expected);
  });
});

describe("useSalahTrackingSession — start", () => {
  it("does nothing on TV", async () => {
    restorePlatform();
    restorePlatform = setPlatform({ OS: "android", isTV: true });
    const result = await setup();
    await act(async () => result.current.start());
    expect(mockedSnapshot).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("builds the snapshot from today's state and stores a new session", async () => {
    mockState.prefs = { ...mockState.prefs, translationLocale: "ur" };
    const result = await setup();
    await act(async () => result.current.start());

    const [input] = lastCallArgs(mockedSnapshot);
    expect(input).toEqual(
      expect.objectContaining({
        location: mockState.location,
        locationDenied: false,
        translationLocale: "ur",
        calendar: "gregorian",
        timeFormat: "24",
        salahCompleted: 2,
        salahTotal: 5,
        prayerStatus: { fajr: "on_time" },
        streakDays: 4,
        qazaRemaining: 10,
        khatmPlan: null,
        khatmAyahsRead: 12,
        tasbeehToday: null,
        fridayChecklistDone: {},
      }),
    );
    expect(typeof input.theme.isDark).toBe("boolean");
    expect(typeof input.theme.followsSystem).toBe("boolean");
    expect(createSalahTrackingSession).toHaveBeenCalledWith(SNAPSHOT);
    expect(mockUpdate).toHaveBeenCalledWith({
      salahTrackingSession: { id: "session-new", status: "active" },
    });
    expect(triggerHaptic).toHaveBeenCalledWith("success");
    // Signed out: no remote schedule.
    expect(mockedSchedule).not.toHaveBeenCalled();
    expect(mockedWebPush).not.toHaveBeenCalled();
    expect(mockedExpoToken).not.toHaveBeenCalled();
  });

  it("falls back to the UI locale for translations when none is set", async () => {
    const result = await setup();
    await act(async () => result.current.start());
    const [input] = lastCallArgs(mockedSnapshot);
    expect(input.translationLocale).toBe(input.locale);
  });

  it("builds the snapshot in English before i18n has a language", async () => {
    const language = i18n.language;
    Object.assign(i18n, { language: undefined });
    try {
      const result = await setup();
      await act(async () => result.current.start());
      expect(lastCallArgs(mockedSnapshot)[0].locale).toBe("en");
    } finally {
      Object.assign(i18n, { language });
    }
  });

  it("passes no location when permission is denied and shows the default-location toast", async () => {
    mockState.locationStatus = "denied";
    mockedSnapshot.mockReturnValue({ ...SNAPSHOT, locationDenied: true } as never);
    const result = await setup();
    await act(async () => result.current.start());

    const [input] = lastCallArgs(mockedSnapshot);
    expect(input.location).toBeNull();
    expect(input.locationDenied).toBe(true);
    expect(mockToast.error).toHaveBeenCalledTimes(1);
    expect(createSalahTrackingSession).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("registers an Expo push schedule on Android when signed in", async () => {
    restorePlatform();
    restorePlatform = setPlatform({ OS: "android", isTV: false });
    setMockAuth({ session: { accessToken: "tok" }, isGuest: false });
    mockedExpoToken.mockResolvedValue("ExponentPushToken[abc]");
    const result = await setup();
    await act(async () => result.current.start());
    await flush();

    expect(mockedSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "tok",
        channel: "expo",
        target: "ExponentPushToken[abc]",
        session: { id: "session-new", status: "active" },
        snapshot: SNAPSHOT,
        stopLabel: expect.any(String),
      }),
    );
  });

  it("skips the Android schedule when no Expo token is available", async () => {
    restorePlatform();
    restorePlatform = setPlatform({ OS: "android", isTV: false });
    setMockAuth({ session: { accessToken: "tok" }, isGuest: false });
    mockedExpoToken.mockResolvedValue(null as never);
    const result = await setup();
    await act(async () => result.current.start());
    await flush();

    expect(mockedExpoToken).toHaveBeenCalled();
    expect(mockedSchedule).not.toHaveBeenCalled();
  });

  it("registers nothing remotely on iOS even when signed in", async () => {
    setMockAuth({ session: { accessToken: "tok" }, isGuest: false });
    const result = await setup();
    await act(async () => result.current.start());
    await flush();

    expect(mockedExpoToken).not.toHaveBeenCalled();
    expect(mockedWebPush).not.toHaveBeenCalled();
    expect(mockedSchedule).not.toHaveBeenCalled();
  });

  describe("on web", () => {
    beforeEach(() => {
      restorePlatform();
      restorePlatform = setPlatform({ OS: "web", isTV: false });
      setMockAuth({ session: { accessToken: "tok" }, isGuest: false });
    });

    it("registers a web-push schedule with the serialized subscription", async () => {
      mockedWebPush.mockResolvedValue({
        endpoint: "https://push.example/1",
        expirationTime: 123,
        keys: { p256dh: "p", auth: "a" },
      } as never);
      const result = await setup();
      await act(async () => result.current.start());
      await flush();

      expect(mockedWebPush).toHaveBeenCalledWith("tok");
      const [args] = lastCallArgs(mockedSchedule);
      expect(args.channel).toBe("web_push");
      expect(JSON.parse(args.target)).toEqual({
        endpoint: "https://push.example/1",
        expirationTime: 123,
        keys: { p256dh: "p", auth: "a" },
      });
    });

    it("serializes a missing expiration time as null", async () => {
      mockedWebPush.mockResolvedValue({
        endpoint: "https://push.example/2",
        keys: { p256dh: "p", auth: "a" },
      } as never);
      const result = await setup();
      await act(async () => result.current.start());
      await flush();

      const [args] = lastCallArgs(mockedSchedule);
      expect(JSON.parse(args.target).expirationTime).toBeNull();
    });

    it.each([
      ["no subscription", null],
      ["no endpoint", { endpoint: "", keys: { p256dh: "p", auth: "a" } }],
      ["no keys", { endpoint: "https://push.example/3" }],
      ["no p256dh key", { endpoint: "https://push.example/3", keys: { auth: "a" } }],
      ["no auth key", { endpoint: "https://push.example/3", keys: { p256dh: "p" } }],
    ])("skips the schedule when the subscription has %s", async (_label, subscription) => {
      mockedWebPush.mockResolvedValue(subscription as never);
      const result = await setup();
      await act(async () => result.current.start());
      await flush();

      expect(mockedWebPush).toHaveBeenCalled();
      expect(mockedSchedule).not.toHaveBeenCalled();
    });

    it("swallows remote registration failures (local alarms stay authoritative)", async () => {
      mockedWebPush.mockRejectedValue(new Error("push denied"));
      const result = await setup();
      await act(async () => result.current.start());
      await flush();

      expect(mockUpdate).toHaveBeenCalledTimes(1);
      expect(mockedSchedule).not.toHaveBeenCalled();
    });
  });
});

describe("useSalahTrackingSession — stop", () => {
  it("does nothing without a session", async () => {
    const result = await setup();
    await act(async () => result.current.stop());
    expect(endSalahTrackingSession).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(triggerHaptic).not.toHaveBeenCalled();
  });

  it("ends the session locally when signed out", async () => {
    const session = { id: "s1", status: "active", dismissed: false };
    mockState.prefs = { ...mockState.prefs, salahTrackingSession: session };
    const result = await setup();
    await act(async () => result.current.stop());

    expect(endSalahTrackingSession).toHaveBeenCalledWith(session, "ended");
    expect(mockUpdate).toHaveBeenCalledWith({
      salahTrackingSession: { ...session, status: "ended" },
    });
    expect(triggerHaptic).toHaveBeenCalledWith("light");
    expect(endSurfacePushRegistration).not.toHaveBeenCalled();
  });

  it("also ends the remote registration when signed in", async () => {
    setMockAuth({ session: { accessToken: "tok" }, isGuest: false });
    mockState.prefs = {
      ...mockState.prefs,
      salahTrackingSession: { id: "s1", status: "active", dismissed: false },
    };
    const result = await setup();
    await act(async () => result.current.stop());

    expect(endSurfacePushRegistration).toHaveBeenCalledWith("tok", undefined, "ended");
  });
});
