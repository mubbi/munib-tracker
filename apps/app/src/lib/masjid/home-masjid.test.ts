import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import { masjidKey } from "@munib-tracker/shared/masjid";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { fetchMasjidDetail } from "@/lib/masjid/api";
import {
  ensureHomeMasjidLoaded,
  type HomeMasjidCache,
  homeMasjidCacheStore,
  iqamahFor,
  refreshHomeMasjidCache,
  requestIqamahReschedule,
  resolveHomeIqamah,
  setHomeMasjid,
  useHomeIqamahTimetable,
  useHomeMasjid,
} from "@/lib/masjid/home-masjid";
import { requestReminderReschedule } from "@/lib/notifications/reschedule";
import { homeMasjidTimesActions, homeMasjidTimesStore } from "@/stores/home-masjid-times-store";
import { preferencesStore } from "@/stores/preferences-store";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

jest.mock("@/lib/masjid/api", () => ({ fetchMasjidDetail: jest.fn() }));
jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

const mockFetchDetail = fetchMasjidDetail as jest.MockedFunction<typeof fetchMasjidDetail>;
const mockReschedule = requestReminderReschedule as jest.Mock;

const NOW = new Date("2026-11-30T10:00:00.000Z");
const HOME = { osmType: "node" as const, osmId: "1", name: "East Masjid", lat: 51.5, lon: -0.12 };
const KEY = masjidKey(HOME);
const DETAIL = {
  osmType: "node" as const,
  osmId: "1",
  lat: 51.5,
  lon: -0.12,
  attribution: ["osm"],
  stale: false,
  timetable: {
    daily: { fajr: "05:30" },
    source: { id: "feed", attribution: "Feed", fetchedAt: "2026-11-01T00:00:00Z" },
  },
} as unknown as HomeMasjidCache["detail"];

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW, advanceTimers: true });
  mockFetchDetail.mockReset();
  mockReschedule.mockClear();
  await writeJSON(DB_KEYS.homeMasjidTimes, {});
  await homeMasjidTimesStore.getState().load();
  await homeMasjidCacheStore.getState().set(null);
  await resetPreferences();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("homeMasjidCacheStore", () => {
  it("persists a cache entry and reloads it from storage", async () => {
    const cache = { key: KEY, savedAt: NOW.toISOString(), detail: DETAIL };
    await homeMasjidCacheStore.getState().set(cache);
    expect(await readJSON(DB_KEYS.homeMasjidCache, null)).toEqual(cache);

    homeMasjidCacheStore.setState({ cache: null, isReady: false });
    await homeMasjidCacheStore.getState().load();
    expect(homeMasjidCacheStore.getState()).toMatchObject({ cache, isReady: true });
  });
});

describe("resolveHomeIqamah", () => {
  it("returns null when the cached detail for this masjid has no timetable", () => {
    const cache = {
      key: KEY,
      savedAt: NOW.toISOString(),
      detail: { ...DETAIL, timetable: undefined },
    };
    expect(resolveHomeIqamah(HOME, {}, cache)).toBeNull();
  });
});

describe("hooks", () => {
  it("useHomeMasjid follows the preference and ignores incomplete selections", async () => {
    const { result } = await renderHook(() => useHomeMasjid());
    expect(result.current).toBeNull();
    await setPreferences({ homeMasjid: HOME });
    expect(result.current).toEqual(HOME);
    await setPreferences({ homeMasjid: { ...HOME, osmId: "" } });
    expect(result.current).toBeNull();
  });

  it("useHomeIqamahTimetable prefers the user's own times over the public cache", async () => {
    await setPreferences({ homeMasjid: HOME });
    const { result } = await renderHook(() => useHomeIqamahTimetable());
    expect(result.current).toBeNull();

    await act(() =>
      homeMasjidCacheStore.getState().set({ key: KEY, savedAt: NOW.toISOString(), detail: DETAIL }),
    );
    expect(result.current?.daily?.fajr).toBe("05:30");

    await act(() => homeMasjidTimesActions.save(KEY, { daily: { fajr: "06:10" } }));
    expect(result.current?.daily?.fajr).toBe("06:10");
  });
});

describe("iqamahFor", () => {
  it("reads the stored home masjid timetable by default", async () => {
    expect(iqamahFor("2026-11-25", "fajr")).toBeNull();
    await setPreferences({ homeMasjid: HOME });
    await homeMasjidTimesActions.save(KEY, { daily: { fajr: "06:10" } });
    expect(iqamahFor("2026-11-25", "fajr")).toBe("06:10");
  });

  it("accepts a Date and an explicit timetable", () => {
    const timetable = { daily: { asr: "15:15" } } as Parameters<typeof iqamahFor>[2];
    expect(iqamahFor(new Date(2026, 10, 25, 12), "asr", timetable)).toBe("15:15");
    expect(iqamahFor(new Date(2026, 10, 25, 12), "asr", null)).toBeNull();
  });
});

describe("ensureHomeMasjidLoaded", () => {
  it("loads only the stores that are not ready yet", async () => {
    await writeJSON(DB_KEYS.homeMasjidCache, {
      key: KEY,
      savedAt: NOW.toISOString(),
      detail: DETAIL,
    });
    homeMasjidCacheStore.setState({ cache: null, isReady: false });
    const timesLoad = jest.spyOn(homeMasjidTimesStore.getState(), "load");

    await ensureHomeMasjidLoaded();

    expect(timesLoad).not.toHaveBeenCalled();
    expect(homeMasjidCacheStore.getState().cache?.key).toBe(KEY);
    timesLoad.mockRestore();
  });

  it("loads nothing when both stores are ready", async () => {
    await homeMasjidCacheStore.getState().set(null);
    const timesLoad = jest.spyOn(homeMasjidTimesStore.getState(), "load");
    const cacheLoad = jest.spyOn(homeMasjidCacheStore.getState(), "load");
    await ensureHomeMasjidLoaded();
    expect(timesLoad).not.toHaveBeenCalled();
    expect(cacheLoad).not.toHaveBeenCalled();
    timesLoad.mockRestore();
    cacheLoad.mockRestore();
  });

  it("loads both stores when neither is ready", async () => {
    homeMasjidTimesStore.setState({ times: {}, isReady: false });
    homeMasjidCacheStore.setState({ cache: null, isReady: false });
    await ensureHomeMasjidLoaded();
    expect(homeMasjidTimesStore.getState().isReady).toBe(true);
    expect(homeMasjidCacheStore.getState().isReady).toBe(true);
  });
});

describe("refreshHomeMasjidCache", () => {
  it("caches the selected home masjid's public detail", async () => {
    await setPreferences({ homeMasjid: HOME });
    mockFetchDetail.mockResolvedValueOnce(DETAIL);
    await refreshHomeMasjidCache();
    expect(mockFetchDetail).toHaveBeenCalledWith("node", "1");
    expect(homeMasjidCacheStore.getState().cache).toEqual({
      key: KEY,
      savedAt: NOW.toISOString(),
      detail: DETAIL,
    });
  });

  it("keeps the previous cache when the fetch fails", async () => {
    const previous = { key: KEY, savedAt: "2026-11-01T00:00:00.000Z", detail: DETAIL };
    await homeMasjidCacheStore.getState().set(previous);
    mockFetchDetail.mockRejectedValueOnce(new Error("offline"));
    await refreshHomeMasjidCache(HOME);
    expect(homeMasjidCacheStore.getState().cache).toEqual(previous);
  });

  it("clears the cache when there is no home masjid", async () => {
    await homeMasjidCacheStore
      .getState()
      .set({ key: KEY, savedAt: NOW.toISOString(), detail: DETAIL });
    await refreshHomeMasjidCache();
    expect(mockFetchDetail).not.toHaveBeenCalled();
    expect(homeMasjidCacheStore.getState().cache).toBeNull();
  });
});

describe("setHomeMasjid", () => {
  it("saves the choice, refreshes its public detail and reschedules iqamah reminders", async () => {
    // `update` merges into the persisted prefs, so persist the toggle too.
    const notificationPrefs = DEFAULT_USER_PREFERENCES.notificationPrefs;
    await preferencesStore
      .getState()
      .update({ notificationPrefs: { ...notificationPrefs, iqamah: true } });
    mockFetchDetail.mockResolvedValueOnce(DETAIL);
    try {
      await setHomeMasjid(HOME);
      expect(preferencesStore.getState().prefs.homeMasjid).toEqual(HOME);
      expect(mockReschedule).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(homeMasjidCacheStore.getState().cache?.key).toBe(KEY));
    } finally {
      await preferencesStore.getState().update({ notificationPrefs, homeMasjid: null });
    }
  });
});

describe("requestIqamahReschedule", () => {
  it("does nothing while iqamah reminders are off", () => {
    requestIqamahReschedule();
    expect(mockReschedule).not.toHaveBeenCalled();
  });

  it("reschedules when iqamah reminders are on", async () => {
    await setPreferences({
      notificationPrefs: { ...DEFAULT_USER_PREFERENCES.notificationPrefs, iqamah: true },
    });
    requestIqamahReschedule();
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });
});
