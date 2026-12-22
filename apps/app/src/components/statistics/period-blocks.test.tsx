import type { PrayerId } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { PeriodBlocks } from "@/components/statistics/period-blocks";
import type { StatisticsData } from "@/hooks/use-statistics-data";
import i18n from "@/i18n";
import type { AdhkarSetHistory } from "@/lib/adhkar-history";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const t = i18n.t.bind(i18n);

/** The slice of the Statistics data the period blocks read. */
type PeriodStats = Pick<
  StatisticsData,
  | "periodSummary"
  | "rateRows"
  | "sunnah"
  | "zikrInPeriod"
  | "zikrAllTime"
  | "qaza"
  | "masjidStats"
  | "adhkar"
>;

type StatsOverrides = Omit<Partial<PeriodStats>, "adhkar" | "qaza"> & {
  adhkar?: Partial<PeriodStats["adhkar"]>;
  qaza?: Partial<PeriodStats["qaza"]>;
};

function buildStats(overrides: StatsOverrides = {}): StatisticsData {
  const stats: PeriodStats = {
    periodSummary: {
      completed: 20,
      delayed: 3,
      qaza: 2,
      missed: 1,
      unlogged: 9,
      perfectDays: 4,
      activeDays: 6,
      excusedDays: 0,
      countedDays: 7,
      bestPerfectRun: 3,
      average: 0.8,
    },
    rateRows: [
      {
        prayerId: "fajr",
        completed: 5,
        delayed: 1,
        qaza: 0,
        missed: 1,
        days: 7,
        onTimeRate: 5 / 7,
      },
    ],
    sunnah: { counts: new Map<PrayerId, number>(), jama: 2 },
    zikrInPeriod: 12,
    zikrAllTime: 340,
    masjidStats: { count: 0, perWeek: 0, days: 0 },
    ...overrides,
    qaza: {
      remaining: 10,
      completed: 4,
      total: 14,
      inPeriod: 4,
      perDay: 0.57,
      projection: null,
      perPrayer: [],
      ...overrides.qaza,
    } as PeriodStats["qaza"],
    adhkar: {
      history: [],
      hasHistory: false,
      todaySets: null,
      corpusFailed: false,
      corpusError: undefined,
      retryCorpus: jest.fn(),
      ...overrides.adhkar,
    },
  };
  // The blocks never read the rest of the screen's data.
  return stats as unknown as StatisticsData;
}

const row = (scope: AdhkarSetHistory["scope"], extra: Partial<AdhkarSetHistory> = {}) => ({
  scope,
  doneDays: 3,
  partialDays: 1,
  days: 7,
  ...extra,
});

const metric = (label: string, value: string) => screen.getByLabelText(`${label}: ${value}`);
/** A set's done-days bar (the row's progress bar, labelled with the set's name). */
const bar = (label: string) => screen.getByLabelText(label);
const groupHeader = (title: string) =>
  screen.getByRole("button", { name: `${title}, ${t("statistics.tagPeriod")}` });

describe("PeriodBlocks", () => {
  it("summarises the status mix and per-salah rates", async () => {
    await renderWithTheme(<PeriodBlocks stats={buildStats()} wide={false} />);
    expect(
      screen.getByLabelText(t("statistics.statusMixA11y", { completed: "20", total: "35" })),
    ).toBeTruthy();
    expect(screen.getByText(t("statistics.perSalah"))).toBeTruthy();
    expect(screen.getByText(t("prayers.fajr"))).toBeTruthy();
  });

  it("shows consistency open and folds zikr & qaza until tapped", async () => {
    await renderWithTheme(<PeriodBlocks stats={buildStats()} wide={false} />);
    expect(metric(t("stats.perfectDays"), "4")).toBeTruthy();
    expect(metric(t("statistics.jama"), "2")).toBeTruthy();
    expect(screen.queryByLabelText(`${t("statistics.zikrAllTime")}: 340`)).toBeNull();

    await fireEvent.press(groupHeader(t("statistics.zikrAndQaza")));
    expect(metric(t("statistics.zikrThisPeriod"), "12")).toBeTruthy();
    expect(metric(t("statistics.zikrAllTime"), "340")).toBeTruthy();
    expect(metric(t("statistics.qazaThisPeriod"), "4")).toBeTruthy();
    expect(metric(t("statistics.qazaPerDay"), "0.6")).toBeTruthy();
  });

  it("lays wide screens out in two columns with every group open", async () => {
    await renderWithTheme(<PeriodBlocks stats={buildStats()} wide />);
    expect(
      screen.queryByRole("button", {
        name: `${t("statistics.zikrAndQaza")}, ${t("statistics.tagPeriod")}`,
      }),
    ).toBeNull();
    expect(metric(t("statistics.zikrAllTime"), "340")).toBeTruthy();
    expect(metric(t("statistics.longestPerfectRun"), "3")).toBeTruthy();
  });

  it("hides the Sunnah and masjid groups when the period has none", async () => {
    await renderWithTheme(<PeriodBlocks stats={buildStats()} wide />);
    expect(screen.queryByText(t("statistics.sunnah"))).toBeNull();
    expect(screen.queryByText(t("masjidLog.statsTitle"))).toBeNull();
  });

  it.each([[["tahajjud", "duha"] as PrayerId[]], [["tahajjud", "ishraq", "duha"] as PrayerId[]]])(
    "counts only the Sunnah Salah prayed (%j)",
    async (prayers) => {
      const counts = new Map<PrayerId, number>(prayers.map((p, i) => [p, i + 1]));
      await renderWithTheme(
        <PeriodBlocks stats={buildStats({ sunnah: { counts, jama: 0 } })} wide />,
      );
      expect(screen.getByText(t("statistics.sunnah"))).toBeTruthy();
      prayers.forEach((p, i) => {
        expect(metric(t(`prayers.${p}`), String(i + 1))).toBeTruthy();
      });
      if (!prayers.includes("ishraq")) {
        expect(screen.queryByLabelText(t("prayers.ishraq"), { exact: false })).toBeNull();
      }
    },
  );

  it("shows Salah logged at the masjid with a weekly rate", async () => {
    await renderWithTheme(
      <PeriodBlocks
        stats={buildStats({ masjidStats: { count: 9, perWeek: 2.25, days: 6 } })}
        wide
      />,
    );
    expect(metric(t("masjidLog.statsCount"), "9")).toBeTruthy();
    expect(metric(t("masjidLog.statsPerWeek"), "2.3")).toBeTruthy();
  });

  it("lists each adhkar set's done days, naming lists, after-Salah sets and categories", async () => {
    const history = [
      row({ categoryId: "morning" }),
      row({ categoryId: "after_prayer", prayer: "maghrib" }),
      row({ categoryId: "anytime", listId: "zlist_1" }, { title: "Travel" }),
      row({ categoryId: "anytime", listId: "zlist_2" }, { title: "", doneDays: 0, days: 0 }),
    ];
    await renderWithTheme(
      <PeriodBlocks stats={buildStats({ adhkar: { history, hasHistory: true } })} wide={false} />,
    );

    const afterMaghrib = t("zikrSession.afterPrayerEyebrow", { prayer: t("prayers.maghrib") });
    for (const label of [t("zikrCat.morning"), afterMaghrib, "Travel"]) {
      expect(bar(label)).toHaveProp("accessibilityValue", { now: 43, min: 0, max: 100 });
    }
    expect(bar(t("zikrLists.listFallbackTitle"))).toHaveProp("accessibilityValue", {
      now: 0,
      min: 0,
      max: 100,
    });
    expect(screen.getAllByText(t("statistics.adhkarDays", { done: "3", days: "7" }))).toHaveLength(
      3,
    );
  });

  it("shows nothing for adhkar with no history", async () => {
    await renderWithTheme(<PeriodBlocks stats={buildStats()} wide={false} />);
    expect(screen.queryByText(t("statistics.adhkarBySet"))).toBeNull();
  });

  it("offers a retry when the adhkar corpus failed to load", async () => {
    const retryCorpus = jest.fn();
    await renderWithTheme(
      <PeriodBlocks
        stats={buildStats({
          adhkar: { corpusFailed: true, corpusError: new Error("boom"), retryCorpus },
        })}
        wide
      />,
    );
    await fireEvent.press(screen.getByRole("button", { name: t("common.tryAgain") }));
    expect(retryCorpus).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t("statistics.adhkarBySet"))).toBeNull();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("keeps every group open (no folding with a remote)", async () => {
      await renderWithTheme(<PeriodBlocks stats={buildStats()} wide={false} />);
      expect(metric(t("statistics.zikrAllTime"), "340")).toBeTruthy();
    });
  });
});
