import { screen } from "@testing-library/react-native";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import i18n from "@/i18n";
import en from "@/i18n/en.json";
import { localizedWeekdayInitials } from "@/lib/calendar";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { HabitsWeekStrip } from "./habits-week-strip";

type Day = { date: string; done: number; total: number };

const TODAY = "2026-11-30"; // a Monday
const label = (index: number) => localizedWeekdayInitials("en")[index]?.label ?? "";

/** The host view behind a day's accessibility label. */
const dayNode = (name: string) => screen.getByLabelText(name);

/** The day's filled bar (track → fill), or undefined when the bar is empty. */
function fillOf(name: string) {
  const track = dayNode(name).children[0] as { children: { props: { style: unknown } }[] };
  const fill = track.children[0];
  return fill ? flattenStyle(fill.props.style) : undefined;
}

async function tokens() {
  const { result } = await renderHookWithTheme(() => useThemeTokens());
  return result.current.tokens;
}

async function setup(days: Day[], footnote?: string) {
  await renderWithTheme(<HabitsWeekStrip days={days} today={TODAY} footnote={footnote} />);
}

afterEach(() => jest.restoreAllMocks());

describe("HabitsWeekStrip", () => {
  it("fills each day by the share kept: full in success, partial in accent, none empty", async () => {
    const { status, accentBorder } = await tokens();
    await setup([
      { date: "2026-11-28", done: 3, total: 3 },
      { date: "2026-11-29", done: 1, total: 4 },
      { date: TODAY, done: 0, total: 2 },
    ]);

    expect(screen.getByText(en.sunnahHabits.week.title)).toBeTruthy();
    const full = fillOf(`${label(6)}: 3 of 3`);
    expect(full?.backgroundColor).toBe(status.success.color);
    expect(full?.height).toBe(28);

    const partial = fillOf(`${label(0)}: 1 of 4`);
    expect(partial?.backgroundColor).toBe(accentBorder);
    expect(partial?.height).toBe(7);

    expect(fillOf(`${label(1)}: 0 of 2`)).toBeUndefined();
  });

  it("caps an over-full day and keeps a tiny share visible", async () => {
    await setup([
      { date: "2026-11-28", done: 5, total: 2 },
      { date: "2026-11-29", done: 1, total: 100 },
    ]);
    expect(fillOf(`${label(6)}: 5 of 2`)?.height).toBe(28);
    expect(fillOf(`${label(0)}: 1 of 100`)?.height).toBe(4);
  });

  it("leaves a day with no habits empty", async () => {
    await setup([{ date: TODAY, done: 0, total: 0 }]);
    expect(fillOf(`${label(1)}: 0 of 0`)).toBeUndefined();
  });

  it("emphasises today's weekday", async () => {
    await setup([
      { date: "2026-11-29", done: 0, total: 1 },
      { date: TODAY, done: 0, total: 1 },
    ]);
    const todayLabel = screen.getAllByText(label(1)).at(-1);
    expect(flattenStyle(todayLabel?.props.style).fontWeight).toBe("700");
    const sunday = screen.getAllByText(label(0)).at(-1);
    expect(flattenStyle(sunday?.props.style).fontWeight).not.toBe("700");
  });

  it("reads partial dates as the first of the month / January", async () => {
    // "2026" → 1 Jan 2026 (a Thursday); "2026-03" → 1 Mar 2026 (a Sunday).
    await setup([
      { date: "2026", done: 0, total: 1 },
      { date: "2026-03", done: 0, total: 2 },
    ]);
    expect(dayNode(`${label(4)}: 0 of 1`)).toBeTruthy();
    expect(dayNode(`${label(0)}: 0 of 2`)).toBeTruthy();
  });

  it("gives an unreadable date no weekday label", async () => {
    await setup([{ date: "not-a-date", done: 0, total: 1 }]);
    expect(dayNode(": 0 of 1")).toBeTruthy();
  });

  it("falls back to English weekday initials without a language", async () => {
    jest.replaceProperty(i18n, "language", undefined as unknown as string);
    await setup([{ date: TODAY, done: 0, total: 1 }]);
    expect(dayNode(`${label(1)}: 0 of 1`)).toBeTruthy();
  });

  it("shows the footnote only when given", async () => {
    await setup([{ date: TODAY, done: 1, total: 1 }], "Most consistent: Smile");
    expect(screen.getByText("Most consistent: Smile")).toBeTruthy();
  });

  it("omits the footnote line without one", async () => {
    await setup([{ date: TODAY, done: 1, total: 1 }]);
    expect(screen.queryByText(/^Most consistent/)).toBeNull();
    expect(screen.getByText(label(1))).toBeTruthy();
  });
});
