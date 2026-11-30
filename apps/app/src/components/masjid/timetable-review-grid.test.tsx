import { fireEvent, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { TimetableReviewGrid } from "@/components/masjid/timetable-review-grid";
import type { WallClockValue } from "@/components/ui/wall-clock-picker";
import type { DraftCell, DraftRow, IqamahPrayer, ReviewDraft } from "@/lib/timetable-ocr/review";
import { lastProps } from "@/test-support/mock-calls";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

// Local sheet stand-in that also renders the title (the shared mock drops it).
jest.mock("@/components/ui/sheet", () => {
  const { Pressable: P, Text: T, View: V } = require("react-native");
  return {
    __esModule: true,
    Sheet: ({
      visible,
      onClose,
      title,
      children,
    }: {
      visible: boolean;
      onClose: () => void;
      title?: string;
      children: ReactNode;
    }) =>
      visible ? (
        <V testID="sheet">
          <T testID="sheet-title">{title}</T>
          <P testID="sheet-close" accessibilityRole="button" onPress={onClose} />
          {children}
        </V>
      ) : null,
  };
});

jest.mock("@/components/ui/wall-clock-picker", () => ({
  WallClockPicker: jest.fn(() => null),
}));

const { WallClockPicker } = jest.requireMock("@/components/ui/wall-clock-picker") as {
  WallClockPicker: jest.Mock;
};

const PRAYERS: IqamahPrayer[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];

function cell(overrides: Partial<DraftCell> = {}): DraftCell {
  return { text: "", needsReview: false, flags: [], raw: "", edited: false, ...overrides };
}

function row(
  day: number | null,
  cells: Partial<Record<IqamahPrayer, Partial<DraftCell>>> = {},
  monthOffset?: number,
): DraftRow {
  const all = Object.fromEntries(PRAYERS.map((p) => [p, cell(cells[p])])) as Record<
    IqamahPrayer,
    DraftCell
  >;
  return { day, cells: all, ...(monthOffset === undefined ? {} : { monthOffset }) };
}

function draftOf(rows: DraftRow[], extra: Partial<ReviewDraft> = {}): ReviewDraft {
  return { layout: "monthly", rows, jumuah: [], ...extra };
}

const dayLabel = (day: number, monthOffset: number) => `Day ${day}+${monthOffset}`;

async function renderGrid(draft: ReviewDraft) {
  const onEdit = jest.fn();
  const view = await renderWithTheme(
    <TimetableReviewGrid draft={draft} dayLabel={dayLabel} onEdit={onEdit} />,
  );
  return { onEdit, view };
}

/** The pressable cell for a Salah in the row whose cell text is `text`. */
const cellButton = (prayer: string, text: string) =>
  screen.getByRole("button", { name: `${prayer}, ${text}` });

beforeEach(() => WallClockPicker.mockClear());

describe("TimetableReviewGrid cells", () => {
  it("shows an empty cell as --:-- with a 'no time set' label and no hint", async () => {
    await renderGrid(draftOf([row(1)]));
    const button = cellButton("Fajr", "no time set");
    expect(button.props.accessibilityHint).toBeUndefined();
    expect(screen.getAllByText("--:--")).toHaveLength(5);
  });

  it("asks for HH:MM on an invalid cell and paints it danger", async () => {
    await renderGrid(draftOf([row(1, { asr: { text: "abc", edited: true } })]));
    const button = cellButton("Asr", "abc");
    expect(button.props.accessibilityHint).toBe("Type the time as HH:MM, for example 13:30.");
    const fajr = flattenStyle(cellButton("Fajr", "no time set").props.style);
    expect(flattenStyle(button.props.style).borderColor).not.toBe(fajr.borderColor);
    expect(screen.queryByText(/Saved as/)).toBeNull();
  });

  it("explains how an edited 12-hour time was read for its Salah", async () => {
    await renderGrid(draftOf([row(1, { isha: { text: "8:15", edited: true } })]));
    const hint = cellButton("Isha", "8:15").props.accessibilityHint as string;
    expect(hint).toMatch(/^Saved as 20:15 \(8:15\s?PM\)$/i);
    expect(screen.getByText(hint)).toBeTruthy();
  });

  it("shows the reading of an edited 24-hour time without reinterpreting it", async () => {
    await renderGrid(draftOf([row(1, { maghrib: { text: "18:05", edited: true } })]));
    const hint = cellButton("Maghrib", "18:05").props.accessibilityHint as string;
    expect(hint).toMatch(/^Saved as 18:05 \(6:05\s?PM\)$/i);
    expect(screen.getByText(hint)).toBeTruthy();
  });

  it("does not show a reading for an edited cell that was cleared", async () => {
    await renderGrid(draftOf([row(1, { fajr: { text: "", edited: true } })]));
    expect(cellButton("Fajr", "no time set").props.accessibilityHint).toBeUndefined();
    expect(screen.queryByText(/Saved as/)).toBeNull();
  });

  it("hints the most useful flag first and dedupes the row summary", async () => {
    await renderGrid(
      draftOf([
        row(2, {
          fajr: { text: "05:00", needsReview: true, flags: ["lowConfidence", "columnUnclear"] },
          dhuhr: { text: "13:00", needsReview: true, flags: ["missing"] },
          asr: { text: "16:00", needsReview: true, flags: [] },
          maghrib: { text: "18:00", needsReview: true, flags: ["lowConfidence"] },
          isha: { text: "20:00", needsReview: true, flags: ["kindAssumed"] },
        }),
      ]),
    );
    expect(cellButton("Fajr", "05:00").props.accessibilityHint).toBe(
      "Column heading unclear — check which Salah this is",
    );
    expect(cellButton("Dhuhr", "13:00").props.accessibilityHint).toBe("Not found on the sheet");
    // No known flag → falls back to "Hard to read".
    expect(cellButton("Asr", "16:00").props.accessibilityHint).toBe("Hard to read");
    expect(
      screen.getByText(
        "Column heading unclear — check which Salah this is · Not found on the sheet · Hard to read · Assumed to be the iqamah",
      ),
    ).toBeTruthy();
    expect(flattenStyle(cellButton("Fajr", "05:00").props.style).backgroundColor).toBeDefined();
  });
});

describe("TimetableReviewGrid layout", () => {
  it("lists flagged rows first under headings, with the sheet notes", async () => {
    await renderGrid(
      draftOf(
        [
          row(1, { fajr: { text: "05:00" } }),
          row(2, { fajr: { text: "05:01", needsReview: true, flags: ["orderConflict"] } }),
        ],
        { beginsOnly: true, monthWrap: true },
      ),
    );
    expect(screen.getByText(/only lists start \(Adhan\) times/)).toBeTruthy();
    expect(screen.getByText(/runs into the next month/)).toBeTruthy();
    const titles = screen.getAllByText(/^(Check these first|Everything else|Day \d\+0)$/);
    expect(titles.map((node) => node.props.children)).toEqual([
      "Check these first",
      "Day 2+0",
      "Everything else",
      "Day 1+0",
    ]);
  });

  it("omits the headings and notes when nothing needs checking", async () => {
    await renderGrid(draftOf([row(3, {}, 1)]));
    expect(screen.queryByText("Check these first")).toBeNull();
    expect(screen.queryByText("Everything else")).toBeNull();
    expect(screen.queryByText(/runs into the next month/)).toBeNull();
    expect(screen.getByText("Day 3+1")).toBeTruthy();
  });

  it("shows only the check-first heading when every row is flagged", async () => {
    await renderGrid(draftOf([row(4, { isha: { text: "20:00", needsReview: true } })]));
    expect(screen.getByText("Check these first")).toBeTruthy();
    expect(screen.queryByText("Everything else")).toBeNull();
  });

  it("titles a daily board's single row", async () => {
    await renderGrid({ ...draftOf([row(null)]), layout: "daily" });
    expect(screen.getByText("Daily times")).toBeTruthy();
  });
});

describe("TimetableReviewGrid editing sheet", () => {
  it("opens a picker on the pressed cell's typed time and saves picked times", async () => {
    const { onEdit } = await renderGrid(draftOf([row(5, { isha: { text: "8:15" } }, 1)]));
    expect(screen.queryByTestId("sheet")).toBeNull();
    await fireEvent.press(cellButton("Isha", "8:15"));
    expect(screen.getByTestId("sheet-title").props.children).toBe("Day 5+1 · Isha");
    const picker = lastProps(WallClockPicker) as {
      value: WallClockValue;
      onChange: (v: WallClockValue) => void;
    };
    expect(picker.value).toEqual({ hour: 20, minute: 15 });
    picker.onChange({ hour: 7, minute: 5 });
    expect(onEdit).toHaveBeenCalledWith(5, "isha", "07:05", 1);
  });

  it("starts an empty cell's picker at noon and can't fill down from it", async () => {
    const { onEdit } = await renderGrid(draftOf([row(1), row(2)]));
    await fireEvent.press(screen.getAllByRole("button", { name: "Dhuhr, no time set" })[0]);
    expect((lastProps(WallClockPicker) as { value: WallClockValue }).value).toEqual({
      hour: 12,
      minute: 0,
    });
    const fill = screen.getByRole("button", { name: "Use this time for the rest of the days" });
    expect(fill.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(fill);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("fills the column down for every later day in sheet order, then closes", async () => {
    const rows = [
      row(2, {}, 1),
      row(30),
      row(31, { asr: { text: "16:30" } }, 0),
      row(1, {}, 1),
      row(29),
    ];
    const { onEdit } = await renderGrid(draftOf(rows));
    await fireEvent.press(cellButton("Asr", "16:30"));
    await fireEvent.press(
      screen.getByRole("button", { name: "Use this time for the rest of the days" }),
    );
    expect(onEdit.mock.calls).toEqual([
      [1, "asr", "16:30", 1],
      [2, "asr", "16:30", 1],
    ]);
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("sorts daily rows (no day) alongside dated ones when filling down", async () => {
    const { onEdit } = await renderGrid(
      draftOf([row(3), row(null, { fajr: { text: "05:00" } }), row(2)]),
    );
    await fireEvent.press(cellButton("Fajr", "05:00"));
    await fireEvent.press(
      screen.getByRole("button", { name: "Use this time for the rest of the days" }),
    );
    expect(onEdit.mock.calls).toEqual([
      [2, "fajr", "05:00", 0],
      [3, "fajr", "05:00", 0],
    ]);
  });

  it("clears the cell and closes", async () => {
    const { onEdit } = await renderGrid(draftOf([row(7, { fajr: { text: "05:10" } })]));
    await fireEvent.press(cellButton("Fajr", "05:10"));
    await fireEvent.press(screen.getByRole("button", { name: "Clear time" }));
    expect(onEdit).toHaveBeenCalledWith(7, "fajr", "", 0);
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it.each([
    ["Done", "Done"],
    ["the sheet's close", null],
  ])("closes from %s without editing", async (_name, label) => {
    const { onEdit } = await renderGrid(draftOf([row(7, { fajr: { text: "05:10" } })]));
    await fireEvent.press(cellButton("Fajr", "05:10"));
    await fireEvent.press(
      label ? screen.getByRole("button", { name: label }) : screen.getByTestId("sheet-close"),
    );
    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("falls back to noon and disables fill-down when the edited row leaves the draft", async () => {
    const { onEdit, view } = await renderGrid(draftOf([row(8, { fajr: { text: "05:10" } })]));
    await fireEvent.press(cellButton("Fajr", "05:10"));
    await view.rerender(
      <TimetableReviewGrid draft={draftOf([row(9)])} dayLabel={dayLabel} onEdit={onEdit} />,
    );
    expect((lastProps(WallClockPicker) as { value: WallClockValue }).value).toEqual({
      hour: 12,
      minute: 0,
    });
    expect(
      screen.getByRole("button", { name: "Use this time for the rest of the days" }).props
        .accessibilityState,
    ).toMatchObject({ disabled: true });
  });
});
