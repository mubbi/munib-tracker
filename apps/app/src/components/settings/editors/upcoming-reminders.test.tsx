import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, screen, waitFor } from "@testing-library/react-native";
import { AppState } from "react-native";

import en from "@/i18n/en.json";
import type { ScheduledReminderRow } from "@/lib/notifications/build-reminders";
import { hasExactAlarmPermission, supportsPreciseAdhan } from "@/lib/notifications/exact-alarm";
import { readSetting, setSetting } from "@/lib/settings/shortcuts";
import { listScheduled } from "@/notifications/scheduler";
import { preferencesStore } from "@/stores/preferences-store";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { UpcomingRemindersPreview } from "./upcoming-reminders";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/notifications/scheduler",
  () => require("@/test-support/mocks/notifications-scheduler").notificationsSchedulerMock,
);
jest.mock("@/lib/notifications/exact-alarm", () => ({
  supportsPreciseAdhan: jest.fn(() => false),
  hasExactAlarmPermission: jest.fn(async () => true),
}));
jest.mock("@/lib/settings/shortcuts", () => ({
  readSetting: jest.fn(() => false),
  setSetting: jest.fn(async () => undefined),
}));

const PRECISE = "notifications.salah.preciseAdhan";
const mockedList = jest.mocked(listScheduled);
const mockedSupports = jest.mocked(supportsPreciseAdhan);
const mockedPermission = jest.mocked(hasExactAlarmPermission);
const mockedRead = jest.mocked(readSetting);
const mockedSet = jest.mocked(setSetting);

function row(n: number): ScheduledReminderRow {
  return {
    id: `salah-fajr-${n}`,
    title: `Reminder ${n}`,
    body: `Body ${n}`,
    fireAt: new Date(Date.UTC(2026, 10, 30, 4 + n, 0)).toISOString(),
    route: "/",
  };
}

async function enableMaster(masterEnabled = true) {
  await setPreferences({
    notificationPrefs: { ...DEFAULT_USER_PREFERENCES.notificationPrefs, masterEnabled },
  });
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  // No stored theme → the theme provider never writes it back over the seeded prefs.
  await AsyncStorage.clear();
  // Mark the store loaded so the theme provider doesn't reload (and overwrite) the seeded prefs.
  preferencesStore.setState({ isReady: true });
  mockedList.mockResolvedValue([]);
  mockedSupports.mockReturnValue(false);
  mockedPermission.mockResolvedValue(true);
  mockedRead.mockReturnValue(false);
  await enableMaster();
});

afterEach(async () => {
  jest.useRealTimers();
  await resetPreferences();
  preferencesStore.setState({ isReady: false });
});

describe("UpcomingRemindersPreview", () => {
  it("lists at most six upcoming alerts under the hint", async () => {
    mockedList.mockResolvedValue([1, 2, 3, 4, 5, 6, 7].map(row));
    await renderWithTheme(<UpcomingRemindersPreview />);

    expect(await screen.findByText("Reminder 1")).toBeTruthy();
    expect(screen.getByText(en.notif.upcomingHint)).toBeTruthy();
    expect(screen.getByText("Reminder 6")).toBeTruthy();
    expect(screen.queryByText("Reminder 7")).toBeNull();
  });

  describe("one clock for the whole list", () => {
    // Every `useNow()` subscribes to AppState once, so the subscriptions made
    // while the preview mounts must not grow with the number of rows.
    const subscriptions: Record<number, number> = {};

    it.each([1, 6])("counts the clocks started with %i row(s)", async (count) => {
      // Calls through to the real listener; only its call count is read.
      const listen = jest.spyOn(AppState, "addEventListener");
      mockedList.mockResolvedValue(Array.from({ length: count }, (_, i) => row(i + 1)));
      await renderWithTheme(<UpcomingRemindersPreview />);
      expect(await screen.findByText(`Reminder ${count}`)).toBeTruthy();
      subscriptions[count] = listen.mock.calls.length;
      expect(subscriptions[count]).toBeGreaterThan(0);
    });

    it("starts as many with six rows as with one", () => {
      expect(subscriptions[6]).toBe(subscriptions[1]);
    });
  });

  it("drops a row's Upcoming mark when the list's clock passes its time", async () => {
    // 04:30 UTC: the reminders at 05:00 and 06:00 are both ahead.
    jest.useFakeTimers({ now: new Date(Date.UTC(2026, 10, 30, 4, 30)) });
    mockedList.mockResolvedValue([row(1), row(2)]);
    await renderWithTheme(<UpcomingRemindersPreview />);
    await settle();
    expect(screen.getAllByText(en.notifCenter.upcoming)).toHaveLength(2);

    // 05:00:30 — the minute tick lands; nothing reloads the list (same rows).
    mockedList.mockClear();
    await act(async () => {
      jest.advanceTimersByTime(30 * 60_000 + 30_000);
    });
    expect(screen.getAllByText(en.notifCenter.upcoming)).toHaveLength(1);
    expect(screen.getByText("Reminder 1")).toBeTruthy();
    expect(screen.getByText("Reminder 2")).toBeTruthy();
  });

  it("shows only the hint while notifications are off", async () => {
    await enableMaster(false);
    mockedList.mockResolvedValue([row(1)]);
    await renderWithTheme(<UpcomingRemindersPreview />);
    await settle();

    expect(mockedList).toHaveBeenCalled();
    expect(screen.getByText(en.notif.upcomingHint)).toBeTruthy();
    expect(screen.queryByText("Reminder 1")).toBeNull();
  });

  it("falls back to the hint when the schedule can't be read", async () => {
    mockedList.mockRejectedValue(new Error("no scheduler"));
    await renderWithTheme(<UpcomingRemindersPreview />);
    await settle();

    expect(screen.getByText(en.notif.upcomingHint)).toBeTruthy();
    expect(screen.queryByText(/^Reminder/)).toBeNull();
  });

  it("refreshes the preview shortly after mounting / a preference change", async () => {
    jest.useFakeTimers();
    await renderWithTheme(<UpcomingRemindersPreview />);
    await settle();
    expect(mockedList).toHaveBeenCalledTimes(1);

    mockedList.mockResolvedValue([row(2)]);
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await settle();

    expect(mockedList).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Reminder 2")).toBeTruthy();
  });

  it("turns Precise Adhan off when the exact-alarm permission was revoked", async () => {
    mockedSupports.mockReturnValue(true);
    mockedRead.mockReturnValue(true);
    mockedPermission.mockResolvedValue(false);
    await renderWithTheme(<UpcomingRemindersPreview />);

    await waitFor(() => expect(mockedSet).toHaveBeenCalledWith(PRECISE, false));
    expect(mockedRead).toHaveBeenCalledWith(PRECISE);
  });

  it("keeps Precise Adhan on while the permission is still granted", async () => {
    mockedSupports.mockReturnValue(true);
    mockedRead.mockReturnValue(true);
    await renderWithTheme(<UpcomingRemindersPreview />);
    await settle();

    expect(mockedPermission).toHaveBeenCalled();
    expect(mockedSet).not.toHaveBeenCalled();
  });

  it("doesn't check the permission when Precise Adhan is off", async () => {
    mockedSupports.mockReturnValue(true);
    await renderWithTheme(<UpcomingRemindersPreview />);
    await settle();

    expect(mockedPermission).not.toHaveBeenCalled();
  });

  it("doesn't check the permission where precise adhan isn't supported", async () => {
    mockedRead.mockReturnValue(true);
    await renderWithTheme(<UpcomingRemindersPreview />);
    await settle();

    expect(mockedRead).not.toHaveBeenCalled();
    expect(mockedPermission).not.toHaveBeenCalled();
  });
});
