import { RAWATIB_PRAYERS } from "@munib-tracker/shared/constants";
import type { PrayerId, PrayerLog } from "@munib-tracker/shared/types";
import type { RawatibConfig } from "@munib-tracker/shared/utils";
import { fireEvent, screen } from "@testing-library/react-native";

import { BorderWidth } from "@/constants/theme";
import { useRawatibConfig } from "@/hooks/use-rawatib";
import en from "@/i18n/en.json";
import { indexPrayerDays } from "@/lib/statistics";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { RawatibStatsCard } from "./rawatib-stats-card";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/hooks/use-rawatib", () => ({ useRawatibConfig: jest.fn() }));
jest.mock("@/components/hadith/hadith-excerpt-card", () => ({
  HadithExcerptCard: require("@/test-support/mocks/stub-component").stubComponent("hadith-card"),
}));

const TODAY = "2026-11-30";
const WEEK = { from: "2026-11-24", to: TODAY };

function config(overrides: Partial<RawatibConfig> = {}): RawatibConfig {
  return {
    enabled: true,
    needsChoice: false,
    preset: 12,
    presetSource: "user",
    school: null,
    extras: [],
    ids: [...RAWATIB_PRAYERS],
    ...overrides,
  };
}

function log(prayerId: PrayerId, date: string, overrides: Partial<PrayerLog> = {}): PrayerLog {
  return buildPrayerLog({ prayerId, date, ...overrides });
}

/** Every mu'akkadah row completed on `date`. */
function fullDay(date: string): PrayerLog[] {
  return RAWATIB_PRAYERS.map((id) => log(id, date));
}

async function setup(
  logs: PrayerLog[],
  overrides: Partial<RawatibConfig> = {},
  period: { from: string; to: string } = WEEK,
) {
  jest.mocked(useRawatibConfig).mockReturnValue(config(overrides));
  await renderWithTheme(
    <RawatibStatsCard
      logs={logs}
      index={indexPrayerDays(logs)}
      from={period.from}
      to={period.to}
      today={TODAY}
      formatCount={(n) => `#${n}`}
    />,
  );
}

const gridCells = () =>
  screen.getByTestId("rawatib-grid").children as { props: { style: unknown } }[];
const cellStyles = () => gridCells().map((cell) => flattenStyle(cell.props.style));

beforeEach(() => resetExpoRouterMock());

describe("RawatibStatsCard", () => {
  it("hides itself when rawatib are off and nothing was ever logged", async () => {
    await setup([], { enabled: false });
    expect(screen.queryByText(en.rawatib.stats.title)).toBeNull();
    expect(screen.toJSON()).toBeNull();
  });

  it("shows an empty 30-day grid, all faded, when rawatib are on but unlogged", async () => {
    await setup([]);
    expect(screen.getByText(en.rawatib.stats.title)).toBeTruthy();
    expect(
      screen.getByText("Your daily set: 12 rakahs. Kept separate from fard rates."),
    ).toBeTruthy();
    expect(screen.getByText("#0/#12")).toBeTruthy();
    expect(screen.getByText("#0 of #30 days complete")).toBeTruthy();
    expect(screen.getByLabelText("All rawatib prayed on 0 of the last 30 days")).toBeTruthy();
    expect(screen.queryByText(en.rawatib.stats.perRow)).toBeNull();
    const styles = cellStyles();
    expect(styles).toHaveLength(30);
    expect(styles.every((style) => style.opacity === 0.4)).toBe(true);
    // Today's cell is ringed in the accent colour.
    expect(styles.at(-1)?.borderColor).not.toBe("transparent");
    expect(styles.at(0)?.borderColor).toBe("transparent");
  });

  it("shades full, partial, excused and empty days and counts the period", async () => {
    const logs = [
      // First rawatib log (not completed) — days after it count as "none".
      log("fajr_before", "2026-11-20", { status: "missed" }),
      ...fullDay("2026-11-29"),
      log("fajr_before", "2026-11-28"),
      log("dhuhr_before", "2026-11-28"),
      log("fajr", "2026-11-27", { isExcused: true }),
      log("fajr_before", TODAY),
    ];
    await setup(logs);

    expect(screen.getByLabelText("All rawatib prayed on 1 of the last 30 days")).toBeTruthy();
    expect(screen.getByText("#1 of #30 days complete")).toBeTruthy();
    // Today: one two-rakah sunnah toward 12.
    expect(screen.getByText("#2/#12")).toBeTruthy();
    expect(screen.getByText(en.rawatib.stats.perRow)).toBeTruthy();
    expect(screen.getByText(en.rawatib.stats.legend.partial)).toBeTruthy();
    expect(screen.getByText("hadith-card")).toBeTruthy();

    const styles = cellStyles();
    const at = (offsetFromToday: number) => styles[styles.length - 1 - offsetFromToday] ?? {};

    // 11-29 full day: opaque, no outline.
    expect(at(1).opacity).toBe(1);
    expect(at(1).borderWidth).not.toBe(BorderWidth.thin);
    // 11-28 partial (2 of 5): outlined and partly faded.
    expect(at(2).borderWidth).toBe(BorderWidth.thin);
    expect(at(2).opacity).toBeCloseTo(0.6 + (2 / 5) * 0.4);
    // 11-27 excused: dashed.
    expect(at(3).borderStyle).toBe("dashed");
    // 11-26 after the first log, nothing prayed: plain, full opacity.
    expect(at(4).opacity).toBe(1);
    expect(at(4).borderStyle).toBeUndefined();
    // Before the first log: faded.
    expect(at(29).opacity).toBe(0.4);
  });

  it("still shows past data after rawatib were turned off", async () => {
    await setup(fullDay("2026-11-29"), { enabled: false, preset: 10 });
    expect(screen.getByText(en.rawatib.stats.title)).toBeTruthy();
    expect(screen.getByText("#0/#10")).toBeTruthy();
  });

  it("shows when only today's rakahs fall outside the chosen period", async () => {
    await setup(
      [log("fajr_before", TODAY)],
      { enabled: false },
      {
        from: "2026-10-01",
        to: "2026-10-07",
      },
    );
    expect(screen.getByText(en.rawatib.stats.title)).toBeTruthy();
    expect(screen.getByText("#2/#12")).toBeTruthy();
  });

  it("opens the rawatib hub", async () => {
    await setup([]);
    await fireEvent.press(screen.getByText(en.rawatib.stats.openHub));
    expect(mockRouter.push).toHaveBeenCalledWith("/rawatib");
  });
});
