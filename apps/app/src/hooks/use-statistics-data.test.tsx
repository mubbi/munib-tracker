import { getLocalDateString } from "@munib-tracker/shared/utils";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { HadithRepository, PrayerRepository } from "@/db";
import { useStatisticsData } from "@/hooks/use-statistics-data";
import type { StatsPeriod } from "@/lib/statistics";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

async function setup(period: StatsPeriod = "week") {
  return renderHook(({ value }: { value: StatsPeriod }) => useStatisticsData(value), {
    initialProps: { value: period },
  });
}

describe("useStatisticsData", () => {
  afterEach(() => jest.restoreAllMocks());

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
