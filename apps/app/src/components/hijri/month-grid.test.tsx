import { fireEvent, screen } from "@testing-library/react-native";
import { Text, type ViewInstance } from "react-native";
import type { TestInstance } from "test-renderer";

import {
  MonthGrid,
  type MonthGridCell,
  MonthGridHeader,
  MonthGridLegend,
} from "@/components/hijri/month-grid";
import { buildMonthGrid, type CalendarDay } from "@/lib/calendar";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

/** Plain-View stand-in for the TV focus guide (react-native-tvos' native view isn't in Jest). */
jest.mock("@/components/ui/tv-focus-guide", () => {
  const { forwardRef, createElement } = require("react") as typeof import("react");
  const { View } = require("react-native") as typeof import("react-native");
  return {
    TvFocusGuide: forwardRef(function MockGuide(
      props: { destinations?: unknown[] },
      ref: import("react").Ref<unknown>,
    ) {
      return createElement(View, {
        ref,
        testID: "tv-guide",
        accessibilityHint: `destinations:${props.destinations?.length ?? "none"}`,
      });
    }),
  };
});

// November 2026 starts on a Sunday; 15 November is "today".
const TODAY = "2026-11-15";
const WEEKS = buildMonthGrid(2026, 10, TODAY);
const WEEKDAYS = ["S", "M", "T", "W", "T2", "F", "S2"].map((key) => ({
  key,
  label: key.slice(0, 1),
}));
const label = (day: CalendarDay) => `day ${day.date}`;

async function renderGrid(
  cells: Record<string, MonthGridCell> = {},
  extra: Partial<Parameters<typeof MonthGrid>[0]> = {},
) {
  const onPressDay = jest.fn();
  await renderWithTheme(
    <MonthGrid
      weeks={WEEKS}
      weekdays={WEEKDAYS}
      cell={(day) => ({ accessibilityLabel: label(day), ...cells[day.date] })}
      onPressDay={onPressDay}
      {...extra}
    />,
  );
  return { onPressDay };
}

const cellStyle = (date: string) => flattenStyle(screen.getByLabelText(`day ${date}`).props.style);
const symbolsIn = (node: TestInstance) =>
  node.queryAll((n) => typeof n.type === "string" && n.type.includes("Symbol"));

describe("MonthGrid", () => {
  it("renders weekday headers and day numbers; pressing a day reports it", async () => {
    const { onPressDay } = await renderGrid();
    expect(screen.getAllByText("S")).toHaveLength(2);
    expect(screen.getAllByText("20").length).toBeGreaterThanOrEqual(1);
    await fireEvent.press(screen.getByLabelText("day 2026-11-20"));
    expect(onPressDay).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-11-20", day: 20 }),
    );
  });

  it("disables days outside the month unless the screen says otherwise", async () => {
    const lastWeek = WEEKS[WEEKS.length - 1] ?? [];
    const outside = lastWeek.filter((d) => !d.inMonth);
    expect(outside.length).toBeGreaterThan(1);
    const [first, second] = outside as [CalendarDay, CalendarDay];
    await renderGrid({ [second.date]: { disabled: false } });
    expect(screen.getByLabelText(label(first))).toBeDisabled();
    expect(screen.getByLabelText(label(second))).toBeEnabled();
    expect(screen.getByLabelText("day 2026-11-20")).toBeEnabled();
  });

  it("an in-month day can be disabled", async () => {
    const { onPressDay } = await renderGrid({ "2026-11-20": { disabled: true } });
    await fireEvent.press(screen.getByLabelText("day 2026-11-20"));
    expect(onPressDay).not.toHaveBeenCalled();
  });

  it("draws the three fill levels and a check only for a complete day", async () => {
    await renderGrid({
      "2026-11-02": { fill: 1 },
      "2026-11-03": { fill: 2 },
      "2026-11-04": { fill: 3 },
      "2026-11-05": { fill: 0 },
    });
    expect(String(cellStyle("2026-11-02").backgroundColor).slice(-2)).toBe("33");
    expect(String(cellStyle("2026-11-03").backgroundColor).slice(-2)).toBe("66");
    expect(String(cellStyle("2026-11-04").backgroundColor).slice(-2)).toBe("9e");
    const empty = cellStyle("2026-11-06").backgroundColor;
    expect(cellStyle("2026-11-05").backgroundColor).toBe(empty);
    expect(empty).not.toBe(cellStyle("2026-11-02").backgroundColor);
    expect(symbolsIn(screen.getByLabelText("day 2026-11-04"))).toHaveLength(1);
    expect(symbolsIn(screen.getByLabelText("day 2026-11-03"))).toHaveLength(0);
  });

  it("draws at most two markers and the badge text", async () => {
    await renderGrid({
      "2026-11-09": { markers: ["missed", "recommended", "prohibited"], badge: "+2" },
      "2026-11-10": { markers: ["missed"] },
    });
    expect(symbolsIn(screen.getByLabelText("day 2026-11-09"))).toHaveLength(2);
    expect(symbolsIn(screen.getByLabelText("day 2026-11-10"))).toHaveLength(1);
    expect(screen.getByText("+2")).toBeTruthy();
  });

  it("rings today in the accent colour and the selected day in the foreground colour", async () => {
    await renderGrid({ "2026-11-20": { selected: true } });
    const today = cellStyle(TODAY);
    const selected = cellStyle("2026-11-20");
    expect(today.borderWidth).toBeGreaterThan(0);
    expect(selected.borderWidth).toBeGreaterThan(0);
    expect(today.borderColor).not.toBe(selected.borderColor);
    expect(cellStyle("2026-11-21").borderWidth).toBeUndefined();
    expect(screen.getByLabelText("day 2026-11-20")).toBeSelected();
    expect(screen.getByLabelText(`day ${TODAY}`)).not.toBeSelected();
  });

  it("uses bigger tiles when wide", async () => {
    await renderGrid({}, { wide: true });
    expect(cellStyle("2026-11-20").minHeight).toBe(64);
  });

  it("tolerates an empty week row", async () => {
    // An empty row has no first date for its key — React warns, nothing breaks.
    jest.spyOn(console, "error").mockImplementation(() => {});
    await renderWithTheme(
      <MonthGrid weeks={[[]]} weekdays={WEEKDAYS} cell={() => ({})} onPressDay={jest.fn()} />,
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getAllByText("S")).toHaveLength(2);
    jest.mocked(console.error).mockRestore();
  });

  it("ignores the TV plumbing off TV", async () => {
    const cellRefs = { current: new Map<string, ViewInstance | null>() };
    const rowStartGuides = { current: [] as (ViewInstance | null)[] };
    await renderGrid({}, { cellRefs, rowStartGuides, rowEndGuides: rowStartGuides });
    expect(cellRefs.current.size).toBe(0);
    expect(rowStartGuides.current).toHaveLength(0);
    expect(screen.queryAllByTestId("tv-guide")).toHaveLength(0);
    expect(screen.getByLabelText(`day ${TODAY}`).props.hasTVPreferredFocus).toBeUndefined();
  });
});

describe("MonthGrid on TV", () => {
  usePlatform({ isTV: true });

  it("registers cell refs and row-edge guides, and focuses today first", async () => {
    const cellRefs = { current: new Map<string, ViewInstance | null>() };
    const rowStartGuides = { current: [] as (ViewInstance | null)[] };
    const rowEndGuides = { current: [] as (ViewInstance | null)[] };
    await renderGrid(
      { [TODAY]: {} },
      { cellRefs, rowStartGuides, rowEndGuides, guideDestinations: [{} as ViewInstance] },
    );
    expect(cellRefs.current.has(TODAY)).toBe(true);
    expect(cellRefs.current.size).toBe(WEEKS.length * 7);
    expect(rowStartGuides.current).toHaveLength(WEEKS.length);
    expect(rowEndGuides.current).toHaveLength(WEEKS.length);
    expect(rowStartGuides.current.every((node) => node != null)).toBe(true);
    expect(screen.getAllByTestId("tv-guide")).toHaveLength(WEEKS.length * 2);
    expect(screen.getAllByTestId("tv-guide")[0]?.props.accessibilityHint).toBe("destinations:1");
    expect(screen.getByLabelText(`day ${TODAY}`).props.hasTVPreferredFocus).toBe(true);
    expect(screen.getByLabelText("day 2026-11-20").props.hasTVPreferredFocus).toBeUndefined();
    // TV: no accent ring on the tile itself (focus owns it); an inner ring marks today.
    expect(cellStyle(TODAY).borderColor).toBeUndefined();
  });

  it("works without guide destinations or cell refs", async () => {
    const rowStartGuides = { current: [] as (ViewInstance | null)[] };
    const rowEndGuides = { current: [] as (ViewInstance | null)[] };
    await renderGrid({}, { rowStartGuides, rowEndGuides });
    expect(rowEndGuides.current).toHaveLength(WEEKS.length);
    expect(screen.getAllByTestId("tv-guide")).toHaveLength(WEEKS.length * 2);
    // No destinations given: the guides get an empty list.
    expect(screen.getAllByTestId("tv-guide")[0]?.props.accessibilityHint).toBe("destinations:0");
    expect(screen.getByLabelText("day 2026-11-20")).toBeEnabled();
  });

  it("doesn't pre-focus today when it is disabled", async () => {
    await renderGrid({ [TODAY]: { disabled: true } });
    expect(screen.getByLabelText(`day ${TODAY}`).props.hasTVPreferredFocus).toBeUndefined();
  });
});

describe("MonthGridHeader", () => {
  const ICON = { ios: "chevron.left", android: "chevron_left", web: "chevron_left" } as const;

  async function renderHeader(extra: Partial<Parameters<typeof MonthGridHeader>[0]> = {}) {
    const props = {
      label: "November 2026",
      onPrev: jest.fn(),
      onNext: jest.fn(),
      onPick: jest.fn(),
      prevLabel: "Previous month",
      nextLabel: "Next month",
      pickLabel: "Pick a month",
      prevIcon: ICON,
      nextIcon: ICON,
      ...extra,
    };
    await renderWithTheme(<MonthGridHeader {...props} />);
    return props;
  }

  it("navigates months and opens the picker", async () => {
    const props = await renderHeader({ children: <Text>Adjust link</Text> });
    await fireEvent.press(screen.getByLabelText("Previous month"));
    await fireEvent.press(screen.getByLabelText("Next month"));
    await fireEvent.press(screen.getByLabelText("Pick a month, November 2026"));
    expect(props.onPrev).toHaveBeenCalledTimes(1);
    expect(props.onNext).toHaveBeenCalledTimes(1);
    expect(props.onPick).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Adjust link")).toBeTruthy();
    expect(screen.queryByText("Today")).toBeNull();
  });

  it("shows the Today chip only with both a label and a handler", async () => {
    const onToday = jest.fn();
    await renderHeader({ todayLabel: "Today", onToday });
    await fireEvent.press(screen.getByText("Today"));
    expect(onToday).toHaveBeenCalledTimes(1);
  });

  it("hides the Today chip without a handler", async () => {
    await renderHeader({ todayLabel: "Today" });
    expect(screen.queryByText("Today")).toBeNull();
  });
});

describe("MonthGridLegend", () => {
  it("draws marker glyphs and fill swatches with a check for 'complete'", async () => {
    await renderWithTheme(
      <MonthGridLegend
        items={[
          { key: "m", label: "Missed", marker: "missed" },
          { key: "f", label: "Prayed", fills: [0, 1, 3] },
        ]}
      />,
    );
    const item = (text: string) => screen.getByText(text).parent as TestInstance;
    expect(symbolsIn(item("Missed"))).toHaveLength(1);
    const prayed = item("Prayed");
    expect(symbolsIn(prayed)).toHaveLength(1);
    const swatches = prayed.children
      .filter((c): c is TestInstance => typeof c !== "string")
      .map((c) => flattenStyle(c.props.style))
      .filter((s) => s.width === 16);
    expect(swatches).toHaveLength(3);
    expect(swatches[0]?.backgroundColor).toBeUndefined();
    expect(String(swatches[1]?.backgroundColor).slice(-2)).toBe("33");
    expect(String(swatches[2]?.backgroundColor).slice(-2)).toBe("9e");
  });
});
