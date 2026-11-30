import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { PrayerRepository, QazaRepository } from "@/db";
import {
  resetHijriAdjustmentCacheForTests,
  setHijriAdjustment,
  setHijriObserver,
} from "@/lib/hijri";
import { preferencesStore } from "@/stores/preferences-store";
import { voluntaryFastingStore } from "@/stores/voluntary-fasting-store";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";

import { clearFast, excusedReasonForFastDate, markFast, setFastAsQaza } from "./actions";

const TODAY = "2026-07-01";
const PLAIN_DAY = "2026-07-08";

beforeEach(async () => {
  await AsyncStorage.clear();
  setHijriObserver(null);
  setHijriAdjustment(null);
  resetHijriAdjustmentCacheForTests();
  voluntaryFastingStore.setState({ entries: {}, isReady: false });
  preferencesStore.setState({ prefs: { ...DEFAULT_USER_PREFERENCES, madhhab: "hanafi" } });
});

afterEach(() => {
  jest.restoreAllMocks();
  restoreTrackerStore();
});

describe("excusedReasonForFastDate", () => {
  it("returns null for today/future days when no excused reason is set at all", async () => {
    const { activeExcusedReason: _omit, ...prefs } = DEFAULT_USER_PREFERENCES;
    preferencesStore.setState({ prefs: prefs as typeof DEFAULT_USER_PREFERENCES });
    await expect(excusedReasonForFastDate(PLAIN_DAY, TODAY)).resolves.toBeNull();
  });

  it("uses the active excused reason for today/future days", async () => {
    preferencesStore.setState({
      prefs: { ...DEFAULT_USER_PREFERENCES, activeExcusedReason: "travel" },
    });
    await expect(excusedReasonForFastDate(TODAY, TODAY)).resolves.toBe("travel");
  });

  it("defaults `today` to the real local day (a far-future date reads the active reason)", async () => {
    preferencesStore.setState({
      prefs: { ...DEFAULT_USER_PREFERENCES, activeExcusedReason: "sick" },
    });
    await expect(excusedReasonForFastDate("2099-01-05")).resolves.toBe("sick");
  });

  it("reads a past day's own prayer-log flag", async () => {
    const past = "2026-06-20";
    const spy = jest
      .spyOn(PrayerRepository, "getByDate")
      .mockResolvedValue([buildPrayerLog({ date: past, isExcused: true, excusedReason: "hayd" })]);
    await expect(excusedReasonForFastDate(past, TODAY)).resolves.toBe("hayd");
    expect(spy).toHaveBeenCalledWith(past);
  });

  it("returns null for a past day without an excused log", async () => {
    jest.spyOn(PrayerRepository, "getByDate").mockResolvedValue([]);
    await expect(excusedReasonForFastDate("2026-06-20", TODAY)).resolves.toBeNull();
  });
});

describe("markFast", () => {
  it("blocks a past fasted day that the prayer log marks as hayd", async () => {
    const past = "2026-06-20";
    jest
      .spyOn(PrayerRepository, "getByDate")
      .mockResolvedValue([buildPrayerLog({ date: past, isExcused: true, excusedReason: "hayd" })]);
    await expect(markFast(past, "fasted", { today: TODAY })).resolves.toEqual({
      ok: false,
      reason: "hayd",
    });
    expect(voluntaryFastingStore.getState().entries[past]).toBeUndefined();
  });

  it("works with no options (default today) and stores an intended day", async () => {
    const future = "2099-03-02";
    const result = await markFast(future, "intended");
    expect(result.ok).toBe(true);
    expect(voluntaryFastingStore.getState().entries[future]).toMatchObject({ status: "intended" });
  });

  it("stores a private note", async () => {
    const result = await markFast(PLAIN_DAY, "fasted", { note: "With family", today: TODAY });
    expect(result).toEqual({
      ok: true,
      entry: expect.objectContaining({ status: "fasted", note: "With family" }),
    });
  });

  it("decrements and restores roza through the ready tracker store", async () => {
    const performRoza = jest.fn().mockResolvedValue(undefined);
    const restoreRoza = jest.fn().mockResolvedValue(undefined);
    await seedTrackerStore({ isReady: true, performRoza, restoreRoza });
    await QazaRepository.setRoza({ remaining: 2, completed: 0 });

    const marked = await markFast(PLAIN_DAY, "fasted", { asQaza: true, today: TODAY });
    expect(performRoza).toHaveBeenCalledWith(1);
    expect(marked).toEqual({ ok: true, entry: expect.objectContaining({ qazaCounted: true }) });

    await clearFast(PLAIN_DAY);
    expect(restoreRoza).toHaveBeenCalledWith(1);
    expect(voluntaryFastingStore.getState().entries[PLAIN_DAY]).toMatchObject({ deleted: true });
  });
});

describe("setFastAsQaza", () => {
  it("is a no-op returning a null entry when the day has no live entry", async () => {
    await expect(setFastAsQaza(PLAIN_DAY, true)).resolves.toEqual({ ok: true, entry: null });
    expect(voluntaryFastingStore.getState().entries[PLAIN_DAY]).toBeUndefined();
  });
});

describe("clearFast", () => {
  it("does nothing for a day without a live entry", async () => {
    await clearFast(PLAIN_DAY);
    expect(voluntaryFastingStore.getState().entries[PLAIN_DAY]).toBeUndefined();
    expect(voluntaryFastingStore.getState().isReady).toBe(true);
  });

  it("tombstones a plain (non-qaza) fast without touching the roza debt", async () => {
    await QazaRepository.setRoza({ remaining: 5, completed: 1 });
    await markFast(PLAIN_DAY, "fasted", { today: TODAY });
    await clearFast(PLAIN_DAY);
    expect(voluntaryFastingStore.getState().entries[PLAIN_DAY]).toMatchObject({ deleted: true });
    expect(await QazaRepository.getRoza()).toMatchObject({ remaining: 5, completed: 1 });
  });
});
