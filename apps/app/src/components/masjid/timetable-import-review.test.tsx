import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import { TimetableImportReview } from "@/components/masjid/timetable-import-review";
import type { DraftCell, DraftRow, ReviewDraft } from "@/lib/timetable-ocr/review";
import { renderWithTheme } from "@/test-support/render";

const cell = (text: string, needsReview = false): DraftCell => ({
  text,
  needsReview,
  flags: [],
  raw: text,
  edited: false,
});

const row = (day: number | null, fajr = "05:30", extra: Partial<DraftRow> = {}): DraftRow => ({
  day,
  cells: {
    fajr: cell(fajr),
    dhuhr: cell(""),
    asr: cell(""),
    maghrib: cell(""),
    isha: cell(""),
  },
  ...extra,
});

const DAILY: ReviewDraft = { layout: "daily", rows: [row(null)], jumuah: [] };

type Props = ComponentProps<typeof TimetableImportReview>;

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    draft: DAILY,
    period: null,
    photoUri: null,
    locale: "en-GB",
    saving: false,
    onShiftMonth: jest.fn(),
    onChooseDateColumn: jest.fn(),
    onEdit: jest.fn(),
    onEditJumuah: jest.fn(),
    onSave: jest.fn(),
    onRetake: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<TimetableImportReview {...props} />);
  return props;
}

const saveButton = () => screen.getByRole("button", { name: "Save as Your times" });

describe("TimetableImportReview", () => {
  it("summarises a daily draft without photo, month picker, Jumu'ah or mark button", async () => {
    const props = await setup();
    expect(screen.getByText("1 iqamah times found · 0 to check")).toBeTruthy();
    expect(screen.getByText("Daily times")).toBeTruthy();
    expect(screen.queryByLabelText("The timetable photo you took")).toBeNull();
    expect(screen.queryByText("Which month is this sheet for?")).toBeNull();
    expect(screen.queryByText("Mark the times on the photo instead")).toBeNull();
    expect(screen.queryByText("Which column is the date?")).toBeNull();
    expect(screen.queryByLabelText("Jumu'ah")).toBeNull();
    expect(saveButton().props.accessibilityState?.disabled).toBeFalsy();
    await fireEvent.press(saveButton());
    expect(props.onSave).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Use another photo"));
    expect(props.onRetake).toHaveBeenCalledTimes(1);
  });

  it("shows the kept photo and the mark-on-photo action", async () => {
    const onMark = jest.fn();
    await setup({ photoUri: "file:///sheet.jpg", onMark });
    expect(screen.getByLabelText("The timetable photo you took")).toBeTruthy();
    await fireEvent.press(screen.getByText("Mark the times on the photo instead"));
    expect(onMark).toHaveBeenCalledTimes(1);
  });

  it("lets a monthly sheet shift its month and labels rows by date", async () => {
    const draft: ReviewDraft = {
      layout: "monthly",
      rows: [row(3), row(1, "05:00", { monthOffset: 1 })],
      jumuah: [],
    };
    const props = await setup({ draft, period: { year: 2026, month: 11 } });
    const label = new Date(2026, 10, 1).toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
    });
    expect(screen.getByText(label)).toBeTruthy();
    const day = (d: number, m: number) =>
      new Date(2026, m, d).toLocaleDateString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
      });
    expect(screen.getByText(day(3, 10))).toBeTruthy();
    expect(screen.getByText(day(1, 11))).toBeTruthy();
    expect(screen.queryByText(/past the end of this month/)).toBeNull();
    await fireEvent.press(screen.getByText("Previous month"));
    await fireEvent.press(screen.getByText("Next month"));
    expect(props.onShiftMonth).toHaveBeenNthCalledWith(1, -1);
    expect(props.onShiftMonth).toHaveBeenNthCalledWith(2, 1);
  });

  it("warns when a monthly row is past the end of the picked month", async () => {
    const draft: ReviewDraft = { layout: "monthly", rows: [row(31)], jumuah: [] };
    await setup({ draft, period: { year: 2026, month: 11 } });
    expect(
      screen.getByText(
        "Some rows are past the end of this month and won't be saved. Check the month.",
      ),
    ).toBeTruthy();
  });

  it("labels monthly rows by day number and hides the month picker without a period", async () => {
    const draft: ReviewDraft = { layout: "monthly", rows: [row(7)], jumuah: [] };
    await setup({ draft, period: null });
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.queryByText("Which month is this sheet for?")).toBeNull();
  });

  it("blocks saving until the date column is chosen and forwards the choice", async () => {
    const draft: ReviewDraft = {
      ...DAILY,
      dateQuestion: { columns: [{ id: 4, header: null, first: 1, last: 30 }], chosen: null },
    };
    const props = await setup({ draft });
    expect(saveButton().props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(screen.getByText("Days 1 to 30"));
    expect(props.onChooseDateColumn).toHaveBeenCalledWith(4);
  });

  it("edits Jumu'ah slots (iqamah and khutbah) and flags invalid times", async () => {
    const draft: ReviewDraft = {
      ...DAILY,
      jumuah: [
        { text: "13:30", kind: "iqamah" },
        { text: "9999", kind: "khutbah" },
      ],
    };
    const props = await setup({ draft });
    expect(screen.getByText("Jumu'ah 1")).toBeTruthy();
    expect(screen.getByText("Jumu'ah khutbah")).toBeTruthy();
    expect(screen.getByText("1 time isn't in HH:MM format yet.")).toBeTruthy();
    expect(saveButton().props.accessibilityState?.disabled).toBe(true);
    const inputs = screen.getAllByLabelText("Jumu'ah");
    await fireEvent.changeText(inputs[1], "12:45");
    expect(props.onEditJumuah).toHaveBeenCalledWith(1, "12:45");
  });

  it("disables saving while saving or when no time is filled", async () => {
    await setup({ saving: true });
    expect(saveButton().props.accessibilityState?.disabled).toBe(true);
    await screen.unmount();
    await setup({ draft: { layout: "daily", rows: [row(null, "")], jumuah: [] } });
    expect(screen.getByText("0 iqamah times found · 0 to check")).toBeTruthy();
    expect(saveButton().props.accessibilityState?.disabled).toBe(true);
  });
});
