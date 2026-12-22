import { act, renderHook } from "@testing-library/react-native";

import i18n from "@/i18n";
import { refreshRegisteredAndroidWidgets } from "@/lib/appSurfaces/widgets/androidTaskHandler";
import {
  buildWidgetSnapshot,
  writeWidgetSnapshot,
} from "@/lib/appSurfaces/widgets/snapshotStorage";
import { ensureDailyHadithPool } from "@/lib/daily-hadith";
import {
  nativePublishAndroidWidgetPreviews,
  nativePushWearSnapshot,
} from "@/lib/external-commands/native-bridge";
import { syncLiveActivity } from "@/lib/live-activity";
import { syncOngoingNotification } from "@/lib/ongoing-notification";
import { captureAppException } from "@/lib/sentry";
import * as zikrModule from "@/lib/zikr";
import * as zikrListsStoreModule from "@/stores/zikr-lists-store";
import { deferred } from "@/test-support/async";
import { buildWidgetSnapshot as buildSnapshotFixture } from "@/test-support/fixtures/widgets";
import { buildCustomTasbeeh } from "@/test-support/fixtures/zikr";
import { setPlatform } from "@/test-support/platform";

import { useWidgetSnapshotSync } from "./use-widget-snapshot-sync";

jest.mock("@/lib/appSurfaces/widgets/androidTaskHandler", () => ({
  refreshRegisteredAndroidWidgets: jest.fn(async () => undefined),
}));
jest.mock("@/lib/appSurfaces/widgets/snapshotStorage", () => ({
  buildWidgetSnapshot: jest.fn(),
  writeWidgetSnapshot: jest.fn(async () => undefined),
}));
jest.mock("@/lib/daily-hadith", () => ({ ensureDailyHadithPool: jest.fn(async () => undefined) }));
jest.mock("@/lib/external-commands/native-bridge", () => ({
  nativePublishAndroidWidgetPreviews: jest.fn(async () => undefined),
  nativePushWearSnapshot: jest.fn(async () => undefined),
  nativeScheduleWidgetRefresh: jest.fn(async () => undefined),
}));
jest.mock("@/hooks/use-adhkar-clock", () => ({
  useAdhkarClock: () => ({ date: "2026-07-03" }),
}));
jest.mock("@/hooks/use-adhkar-day-counts", () => ({
  useAdhkarDayCounts: () => ({ counts: mockAdhkarCounts }),
}));
const mockAdhkarCounts = { "zikr-1": 3 };
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));
jest.mock("@/lib/live-activity", () => ({ syncLiveActivity: jest.fn(async () => undefined) }));
const mockSyncTvHome = jest.fn(async () => null);
jest.mock("@/lib/tv-home/sync", () => ({
  syncTvHomeSurfaces: (...args: unknown[]) => mockSyncTvHome(...(args as [])),
}));
jest.mock("@/lib/ongoing-notification", () => ({
  syncOngoingNotification: jest.fn(async () => undefined),
}));
jest.mock("@/providers/theme-provider", () => ({
  useTheme: () => ({ scheme: "dark", colors: { accent: "#0a0" }, colorMode: "system" }),
}));
jest.mock("@/stores/custom-tasbeeh-store", () => ({
  useEnsureCustomTasbeehLoaded: jest.fn(),
  useTasbeehUpdatedToday: () => mockState.tasbeehToday,
}));
jest.mock("@/stores/friday-checklist-store", () => ({
  useEnsureFridayChecklistLoaded: jest.fn(),
  useFridayChecklistForDate: () => 2,
}));
jest.mock("@/stores/khatm-store", () => ({
  useEnsureKhatmLoaded: jest.fn(),
  useKhatm: () => ({ plan: null, ayahsRead: 10 }),
}));
jest.mock("@/stores/location-store", () => ({
  useLocation: () => mockState.location,
  useLocationStatus: () => mockState.locationStatus,
}));
jest.mock("@/stores/preferences-store", () => ({
  usePreferences: () => mockState.preferences,
}));
jest.mock("@/features/pin-lock/providers/pin-lock-provider", () => ({
  usePinLock: () => mockState.pinLock,
}));
jest.mock("@/stores/tracker-store", () => ({
  useDailySummary: () => ({
    salahCompleted: 2,
    salahTotal: 5,
    streakDays: 3,
    qazaRemaining: 10,
    qazaCompletedToday: 1,
    qazaTargetToday: 2,
  }),
  useTodayPrayers: () => ({ status: { fajr: "done" } }),
}));

type Session = { status: string; dismissed?: boolean } | undefined;

let mockState: {
  location: { latitude: number; longitude: number } | null;
  locationStatus: string;
  tasbeehToday: ReturnType<typeof buildCustomTasbeeh> | null;
  preferences: {
    timeFormat: string;
    defaultCalendar: string;
    liveActivityEnabled?: boolean;
    translationLocale?: string;
    salahTrackingSession?: Session;
    hijriAdjustment?: { offsetDays: number; updatedAt: string };
  };
  pinLock: { isReady: boolean; isPinEnabled: boolean; hasStoredPin: boolean };
};

const NOW = new Date("2026-11-18T12:00:00Z").getTime();
const MINUTE = 60_000;

const buildMock = buildWidgetSnapshot as jest.Mock;
const liveActivityMock = syncLiveActivity as jest.Mock;

let restorePlatform: () => void = () => {};

async function setup(enabled?: boolean) {
  return renderHook(() => useWidgetSnapshotSync(enabled));
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

/** Builds performed after letting every pending timer (2h) run. */
async function buildsAfterLongWait() {
  await advance(2 * 60 * MINUTE);
  return buildMock.mock.calls.length;
}

/** Debounce (750ms) → idle task (sync in tests) → async native writes. */
async function flushSync() {
  await act(async () => {
    jest.advanceTimersByTime(750);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function snapshotWithPrayer(targetInMin: number, currentAgoMin: number, locationDenied = false) {
  return buildSnapshotFixture({
    locationDenied,
    nextPrayer: {
      targetTimeMs: NOW + targetInMin * MINUTE,
      currentPrayerAtMs: NOW - currentAgoMin * MINUTE,
    },
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.clearAllMocks();
  mockState = {
    location: { latitude: 31.5, longitude: 74.3 },
    locationStatus: "granted",
    tasbeehToday: null,
    preferences: { timeFormat: "24h", defaultCalendar: "gregorian" },
    pinLock: { isReady: true, isPinEnabled: false, hasStoredPin: false },
  };
  buildMock.mockReturnValue(snapshotWithPrayer(60, 5));
});

afterEach(() => {
  jest.useRealTimers();
  restorePlatform();
  restorePlatform = () => {};
});

describe("App Lock flag for the watches (MOB-SEC-15)", () => {
  it.each([
    ["off", { isReady: true, isPinEnabled: false, hasStoredPin: false }, false],
    ["on", { isReady: true, isPinEnabled: true, hasStoredPin: true }, true],
    [
      "enabled without a stored PIN",
      { isReady: true, isPinEnabled: true, hasStoredPin: false },
      false,
    ],
    ["not loaded yet", { isReady: false, isPinEnabled: true, hasStoredPin: true }, false],
  ])("builds with appLocked when App Lock is %s", async (_label, pinLock, expected) => {
    mockState.pinLock = pinLock;
    await setup();
    await flushSync();
    expect(buildMock.mock.calls[0][0].appLocked).toBe(expected);
  });

  it("re-syncs (and re-pushes to Wear) when App Lock turns on", async () => {
    const hook = await setup();
    await flushSync();
    const before = buildMock.mock.calls.length;
    mockState.pinLock = { isReady: true, isPinEnabled: true, hasStoredPin: true };
    await hook.rerender(undefined);
    await flushSync();
    expect(buildMock.mock.calls.length).toBeGreaterThan(before);
    expect(buildMock.mock.calls.at(-1)?.[0].appLocked).toBe(true);
    expect(nativePushWearSnapshot).toHaveBeenCalledTimes(buildMock.mock.calls.length);
  });
});

describe("useWidgetSnapshotSync", () => {
  it("builds and writes the snapshot to every native surface after the debounce", async () => {
    const { unmount } = await setup();
    expect(buildMock).not.toHaveBeenCalled();
    await flushSync();
    expect(ensureDailyHadithPool).toHaveBeenCalled();
    const input = buildMock.mock.calls[0][0];
    expect(input).toEqual(
      expect.objectContaining({
        location: mockState.location,
        locationDenied: false,
        locale: "en",
        translationLocale: "en",
        calendar: "gregorian",
        timeFormat: "24h",
        theme: { isDark: true, primaryColor: "#0a0", followsSystem: true },
        salahCompleted: 2,
        khatmAyahsRead: 10,
        tasbeehToday: null,
        fridayChecklistDone: 2,
      }),
    );
    const snapshot = buildMock.mock.results[0].value;
    expect(writeWidgetSnapshot).toHaveBeenCalledWith(snapshot);
    expect(nativePushWearSnapshot).toHaveBeenCalledWith(JSON.stringify(snapshot));
    expect(refreshRegisteredAndroidWidgets).toHaveBeenCalled();
    expect(nativePublishAndroidWidgetPreviews).toHaveBeenCalledWith(JSON.stringify(snapshot));
    expect(liveActivityMock).toHaveBeenCalledWith({ snapshot, enabled: false });
    expect(syncOngoingNotification).toHaveBeenCalledWith({
      snapshot,
      enabled: false,
      session: null,
    });
    await unmount();
  });

  it("reports a failing native write instead of leaving an unhandled rejection", async () => {
    const failure = new Error("app group unavailable");
    jest.mocked(writeWidgetSnapshot).mockRejectedValueOnce(failure);
    await setup();
    await flushSync();
    await act(async () => {
      await Promise.resolve();
    });
    expect(captureAppException).toHaveBeenCalledWith(failure, {
      tags: { area: "widgets", phase: "snapshot-sync" },
    });
    expect(nativePushWearSnapshot).not.toHaveBeenCalled();
  });

  it("hides the location when permission is denied and passes today's tasbeeh", async () => {
    mockState.locationStatus = "denied";
    mockState.tasbeehToday = buildCustomTasbeeh({ title: "SubhanAllah", count: 5, target: 33 });
    mockState.preferences.translationLocale = "ur";
    const { unmount } = await setup();
    await flushSync();
    expect(buildMock).toHaveBeenCalledWith(
      expect.objectContaining({
        location: null,
        locationDenied: true,
        translationLocale: "ur",
        tasbeehToday: { title: "SubhanAllah", count: 5, target: 33 },
      }),
    );
    await unmount();
  });

  it("does nothing when disabled", async () => {
    const { unmount } = await setup(false);
    await flushSync();
    expect(buildMock).not.toHaveBeenCalled();
    await unmount();
  });

  it("does nothing on web", async () => {
    restorePlatform = setPlatform({ OS: "web" });
    const { unmount } = await setup();
    await flushSync();
    expect(buildMock).not.toHaveBeenCalled();
    await unmount();
  });

  it("feeds the TV home surfaces instead of widgets on TV", async () => {
    restorePlatform = setPlatform({ isTV: true });
    const { unmount } = await setup();
    await flushSync();
    expect(buildMock).toHaveBeenCalled();
    expect(mockSyncTvHome).toHaveBeenCalledWith(expect.anything(), expect.any(Function));
    expect(writeWidgetSnapshot).not.toHaveBeenCalled();
    expect(syncLiveActivity).not.toHaveBeenCalled();
    await unmount();
  });

  it("refreshes again at the next phase boundary while a live activity runs", async () => {
    mockState.preferences.liveActivityEnabled = true;
    const { unmount } = await setup();
    await flushSync();
    expect(liveActivityMock).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }));
    // Synced 750ms in; the current Salah's mark window (15 min) ends 10 min after
    // start, and the refresh lands 1s past it.
    await advance(10 * MINUTE + 1_000 - 750 - 1);
    expect(buildMock).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(buildMock).toHaveBeenCalledTimes(2);
    await unmount();
  });

  it("schedules a boundary refresh for an active, undismissed tracking session", async () => {
    mockState.preferences.salahTrackingSession = { status: "active", dismissed: false };
    const { unmount } = await setup();
    await flushSync();
    expect(syncOngoingNotification).toHaveBeenCalledWith(
      expect.objectContaining({ session: { status: "active", dismissed: false } }),
    );
    await unmount();
    // Unmount cancels the pending boundary refresh.
    expect(await buildsAfterLongWait()).toBe(1);
  });

  it("refreshes at the boundary for an active tracking session", async () => {
    mockState.preferences.salahTrackingSession = { status: "active" };
    const { unmount } = await setup();
    await flushSync();
    expect(await buildsAfterLongWait()).toBeGreaterThan(1);
    await unmount();
  });

  it.each<[string, Session]>([
    ["a dismissed session", { status: "active", dismissed: true }],
    ["an ended session", { status: "ended" }],
  ])("does not schedule a boundary refresh for %s", async (_label, session) => {
    mockState.preferences.salahTrackingSession = session;
    const { unmount } = await setup();
    await flushSync();
    expect(await buildsAfterLongWait()).toBe(1);
    await unmount();
  });

  it("does not schedule a boundary refresh when the location is denied", async () => {
    mockState.preferences.liveActivityEnabled = true;
    buildMock.mockReturnValue(snapshotWithPrayer(60, 5, true));
    const { unmount } = await setup();
    await flushSync();
    expect(await buildsAfterLongWait()).toBe(1);
    await unmount();
  });

  it("does not schedule a boundary refresh when every boundary has passed", async () => {
    mockState.preferences.liveActivityEnabled = true;
    buildMock.mockReturnValue(snapshotWithPrayer(-1, 120));
    const { unmount } = await setup();
    await flushSync();
    expect(await buildsAfterLongWait()).toBe(1);
    await unmount();
  });

  it("replaces a pending boundary refresh on the next sync", async () => {
    mockState.preferences.liveActivityEnabled = true;
    const { rerender, unmount } = await setup();
    await flushSync();
    mockState.preferences = { ...mockState.preferences, timeFormat: "12h" };
    await rerender({});
    await flushSync();
    expect(buildMock).toHaveBeenCalledTimes(2);
    // Only the latest boundary refresh remains.
    await advance(10 * MINUTE + 1_000);
    expect(buildMock).toHaveBeenCalledTimes(3);
    await unmount();
  });

  it("never lets an older sync still loading content overwrite a newer snapshot (MOB-Q-10)", async () => {
    // Cold start: the first sync waits on the hadith chunk; the second hits the warm cache.
    const coldChunk = deferred<void>();
    jest.mocked(ensureDailyHadithPool).mockImplementationOnce(() => coldChunk.promise);
    buildMock.mockImplementation((input: { timeFormat: string }) => ({
      ...snapshotWithPrayer(60, 5),
      builtWith: input.timeFormat,
    }));
    const { rerender, unmount } = await setup();
    await flushSync(); // sync A starts and blocks on the chunk

    mockState.preferences = { ...mockState.preferences, timeFormat: "12h" };
    await rerender({});
    await flushSync(); // sync B is requested while A is still loading

    await act(async () => {
      coldChunk.resolve();
      await Promise.resolve();
    });
    await advance(0);

    const written = jest.mocked(writeWidgetSnapshot).mock.calls.map(([s]) => s);
    expect(written).toEqual([expect.objectContaining({ builtWith: "12h" })]);
    expect(liveActivityMock).toHaveBeenCalledTimes(1);
    expect(liveActivityMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ snapshot: expect.objectContaining({ builtWith: "12h" }) }),
    );
    await unmount();
  });

  it("re-syncs when the Hijri adjustment changes (MOB-Q-11)", async () => {
    const { rerender, unmount } = await setup();
    await flushSync();
    expect(buildMock).toHaveBeenCalledTimes(1);

    // Nothing the builder is handed changes — the adjustment moves hijri.ts output.
    mockState.preferences = {
      ...mockState.preferences,
      hijriAdjustment: { offsetDays: 1, updatedAt: "2026-11-30T00:00:00.000Z" },
    };
    await rerender({});
    await flushSync();

    expect(buildMock).toHaveBeenCalledTimes(2);
    await unmount();
  });

  it("debounces rapid changes into one sync", async () => {
    const { rerender, unmount } = await setup();
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    mockState.preferences = { ...mockState.preferences, timeFormat: "12h" };
    await rerender({});
    await flushSync();
    expect(buildMock).toHaveBeenCalledTimes(1);
    expect(buildMock).toHaveBeenCalledWith(expect.objectContaining({ timeFormat: "12h" }));
    await unmount();
  });

  it("still builds the snapshot when the adhkar corpus or lists fail to load", async () => {
    const corpus = jest
      .spyOn(zikrModule, "ensureZikrCorpus")
      .mockRejectedValueOnce(new Error("offline chunk"));
    const lists = jest
      .spyOn(zikrListsStoreModule, "ensureZikrListsLoaded")
      .mockRejectedValueOnce(new Error("disk"));
    const { unmount } = await setup();
    await flushSync();
    await advance(0);

    expect(corpus).toHaveBeenCalled();
    expect(lists).toHaveBeenCalled();
    expect(writeWidgetSnapshot).toHaveBeenCalledTimes(1);
    expect(captureAppException).not.toHaveBeenCalled();
    corpus.mockRestore();
    lists.mockRestore();
    await unmount();
  });

  it.each<[string, jest.Mock, jest.Mock]>([
    [
      "the snapshot write",
      jest.mocked(writeWidgetSnapshot) as jest.Mock,
      jest.mocked(nativePushWearSnapshot) as jest.Mock,
    ],
    [
      "the Wear push",
      jest.mocked(nativePushWearSnapshot) as jest.Mock,
      jest.mocked(refreshRegisteredAndroidWidgets) as jest.Mock,
    ],
    [
      "the widget previews",
      jest.mocked(nativePublishAndroidWidgetPreviews) as jest.Mock,
      liveActivityMock,
    ],
    ["the Live Activity", liveActivityMock, jest.mocked(syncOngoingNotification) as jest.Mock],
  ])("stops an older sync after %s once a newer one is waiting", async (_label, step, next) => {
    const gate = deferred<void>();
    step.mockImplementationOnce(() => gate.promise);
    buildMock.mockImplementation((input: { timeFormat: string }) => ({
      ...snapshotWithPrayer(60, 5),
      builtWith: input.timeFormat,
    }));
    const { rerender, unmount } = await setup();
    await flushSync(); // sync A blocks on `step`

    mockState.preferences = { ...mockState.preferences, timeFormat: "12h" };
    await rerender({});
    await flushSync(); // sync B queues behind A
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
    });
    await advance(0);

    expect(step).toHaveBeenCalledTimes(2);
    expect(next).toHaveBeenCalledTimes(1);
    expect(jest.mocked(writeWidgetSnapshot).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ builtWith: "12h" }),
    );
    await unmount();
  });

  it("stops an older sync after the ongoing notification once a newer one is waiting", async () => {
    mockState.preferences.liveActivityEnabled = true;
    const gate = deferred<void>();
    jest.mocked(syncOngoingNotification).mockImplementationOnce(() => gate.promise);
    const { rerender, unmount } = await setup();
    await flushSync(); // sync A blocks on the ongoing notification

    mockState.preferences = { ...mockState.preferences, timeFormat: "12h" };
    await rerender({});
    await flushSync();
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
    });
    await advance(0);

    expect(syncOngoingNotification).toHaveBeenCalledTimes(2);
    // Only sync B arms a boundary refresh: one more build when it lands.
    expect(await buildsAfterLongWait()).toBe(3);
    await unmount();
  });

  it("writes nothing when a boundary refresh armed by an earlier sync fires after widgets were turned off", async () => {
    mockState.preferences.liveActivityEnabled = true;
    const gate = deferred<void>();
    jest.mocked(syncOngoingNotification).mockImplementationOnce(() => gate.promise);
    const { rerender, unmount } = await renderHook(
      ({ enabled }: { enabled: boolean }) => useWidgetSnapshotSync(enabled),
      { initialProps: { enabled: true } },
    );
    await flushSync(); // the sync waits on the ongoing notification

    await rerender({ enabled: false });
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
    });
    await advance(0); // …then arms its boundary refresh

    expect(await buildsAfterLongWait()).toBe(1);
    expect(writeWidgetSnapshot).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("uses English until i18n has picked a language", async () => {
    const language = jest.replaceProperty(i18n, "language", undefined as unknown as string);
    const { unmount } = await setup();
    await flushSync();

    expect(buildMock).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "en", translationLocale: "en" }),
    );
    language.restore();
    await unmount();
  });
});
