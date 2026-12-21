import { addDays, getLocalDateString } from "@munib-tracker/shared/utils";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { HadithRepository, PrayerRepository } from "@/db";
import { useStatisticsData } from "@/hooks/use-statistics-data";
import { adhkarSetKey } from "@/lib/adhkar-history";
import type { StatsPeriod } from "@/lib/statistics";
import { zikrListsStore } from "@/stores/zikr-lists-store";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { resetZikrListsStores } from "@/test-support/store";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

async function setup(period: StatsPeriod = "week") {
  return renderHook(({ value }: { value: StatsPeriod }) => useStatisticsData(value), {
    initialProps: { value: period },
  });
}

describe("useStatisticsData", () => {
  afterEach(() => jest.restoreAllMocks());

  it("reads a past day's adhkar as it was frozen, own lists included", async () => {
    await resetZikrListsStores();
    // Two days back: before Fajr the live adhkar day is still yesterday.
    const past = addDays(getLocalDateString(), -2);
    let listId = "";
    await act(async () => {
      const { load, createList, recordDay } = zikrListsStore.getState();
      await load();
      listId = (await createList("Commute")).id;
      // No counts are stored for that day: the frozen results alone carry it.
      await recordDay(past, {
        morning: { completed: 4, total: 4, started: true },
        [`list:${listId}`]: { completed: 0, total: 2, started: true },
      });
    });
    jest.spyOn(PrayerRepository, "getAll").mockResolvedValue([]);
    const { result } = await setup();
    await waitFor(() => expect(result.current.adhkar.history.length).toBeGreaterThan(0));

    const row = (key: string) =>
      result.current.adhkar.history.find((entry) => adhkarSetKey(entry.scope) === key);
    expect(row("morning")).toMatchObject({ doneDays: 1, partialDays: 0 });
    expect(row(`list:${listId}`)).toMatchObject({ title: "Commute", doneDays: 0, partialDays: 1 });
    expect(result.current.adhkar.hasHistory).toBe(true);
  });

  it("aggregates the stored logs for the period", async () => {
    const today = getLocalDateString();
    jest.spyOn(PrayerRepository, "getAll").mockResolvedValue([
      buildPrayerLog({
        id: "f",
        prayerId: "fajr",
        date: today,
        status: "completed",
        isJama: true,
      }),
      buildPrayerLog({ id: "t", prayerId: "tahajjud", date: today, status: "completed" }),
    ]);
    const { result } = await setup();
    await waitFor(() => expect(result.current.loaded).toBe(true));

    expect(result.current.isEmpty).toBe(false);
    expect(result.current.periodSummary.completed).toBe(1);
    expect(result.current.sunnah.jama).toBe(1);
    expect(result.current.sunnah.counts.get("tahajjud")).toBe(1);
    expect(result.current.points).toHaveLength(7);
  });

  it("reports a failed load and loads again on retry", async () => {
    // Only this screen reads hadith bookmarks, so the tracker refresh is unaffected.
    const bookmarks = jest
      .spyOn(HadithRepository, "getBookmarks")
      .mockRejectedValueOnce(new Error("disk"));
    jest.spyOn(PrayerRepository, "getAll").mockResolvedValue([]);
    const { result } = await setup();
    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    expect(result.current.loaded).toBe(false);

    await act(async () => {
      result.current.retry();
    });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.loadFailed).toBe(false);
    expect(result.current.isEmpty).toBe(true);
    expect(bookmarks).toHaveBeenCalledTimes(2);
  });

  it("re-aggregates for a new period without reloading", async () => {
    const getAll = jest.spyOn(PrayerRepository, "getAll").mockResolvedValue([]);
    const { result, rerender } = await setup("week");
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const calls = getAll.mock.calls.length;

    await rerender({ value: "month" });
    expect(result.current.points.length).toBeGreaterThanOrEqual(28);
    expect(result.current.months).toBeNull();
    await rerender({ value: "year" });
    expect(result.current.months).toHaveLength(12);
    expect(getAll.mock.calls.length).toBe(calls);
  });
});
