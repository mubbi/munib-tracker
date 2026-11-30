import type {
  FastDayClassification,
  VoluntaryFastEntry,
  VoluntaryFastStatus,
} from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { formatDualCalendarDate } from "@/lib/calendar-format";
import { triggerHaptic } from "@/lib/haptics";
import { queryHostsByRole } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";

import { FastDaySheet, type FastDaySheetProps } from "./fast-day-sheet";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const DATE = "2026-11-30";

function buildClassification(
  overrides: Partial<FastDayClassification> = {},
): FastDayClassification {
  return {
    kinds: ["monday"],
    ruling: "recommended",
    reasons: ["voluntaryFasting.kind.monday"],
    blocking: false,
    isRamadan: false,
    hijri: { year: 1448, month: 6, day: 20 },
    ...overrides,
  };
}

function entryOf(status: VoluntaryFastStatus, extra: Partial<VoluntaryFastEntry> = {}) {
  return { status, updatedAt: "2026-11-30T08:00:00.000Z", ...extra } as VoluntaryFastEntry;
}

async function renderSheet(props: Partial<FastDaySheetProps> = {}) {
  const handlers = {
    onSelect: jest.fn<unknown, [VoluntaryFastStatus | null]>(async () => true),
    onToggleQaza: jest.fn(),
    onClose: jest.fn(),
  };
  await renderWithTheme(
    <FastDaySheet
      visible
      date={DATE}
      classification={buildClassification()}
      entry={undefined}
      locale="en"
      calendar="gregorian"
      rozaRemaining={0}
      excused={null}
      hints={[]}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

const radio = (label: string) => screen.getByRole("radio", { name: label });

afterEach(() => {
  jest.mocked(triggerHaptic).mockClear();
});

describe("FastDaySheet", () => {
  it.each([
    ["no date", { date: null }],
    ["no classification", { classification: null }],
  ])("renders nothing with %s", async (_label, props) => {
    await renderSheet(props);
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("shows the secondary date, ruling, kinds and non-kind reasons", async () => {
    await renderSheet({
      classification: buildClassification({
        kinds: ["monday"],
        reasons: ["voluntaryFasting.kind.monday", "voluntaryFasting.reason.fridayAlone"],
      }),
    });
    const dates = formatDualCalendarDate(new Date(`${DATE}T12:00:00`), "gregorian", "en");
    expect(screen.getByText(dates.secondary)).toBeTruthy();
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(screen.getByText("Monday")).toBeTruthy();
    expect(screen.getByText(/dislike singling out Friday/)).toBeTruthy();
    expect(screen.queryByText("Voluntary fasting after mid-Sha'ban")).toBeNull();
  });

  it("shows the madhhab note and a muted 'Permitted' ruling when the day depends on the school", async () => {
    await renderSheet({
      classification: buildClassification({
        kinds: [],
        ruling: "permitted",
        reasons: [],
        madhhabNoteId: "fasting.afterMidShaban",
      }),
    });
    expect(screen.getByText("Permitted")).toBeTruthy();
    expect(screen.getAllByText("Voluntary fasting after mid-Sha'ban").length).toBeGreaterThan(0);
  });

  it("Eid / Tashriq: blocks Intend and Fasted, explains why, and hides the qaza toggle", async () => {
    await renderSheet({
      classification: buildClassification({ kinds: [], ruling: "prohibited", blocking: true }),
      rozaRemaining: 3,
      excused: "travel",
    });
    expect(screen.getByText("Not allowed")).toBeTruthy();
    expect(screen.getByText(/fasting on Eid and the days of Tashriq is not allowed/)).toBeTruthy();
    expect(radio("Intend")).toBeDisabled();
    expect(radio("Fasted")).toBeDisabled();
    expect(radio("Broke it")).toBeEnabled();
    expect(screen.queryByText("Count as a Qaza fast")).toBeNull();
    // The excused notes are suppressed on a blocking day.
    expect(screen.queryByText(/You can still log a fast/)).toBeNull();
  });

  it("hayd: Fasted is blocked with the hayd notice", async () => {
    await renderSheet({ excused: "hayd" });
    expect(screen.getByText(/Fasting isn't valid during hayd/)).toBeTruthy();
    expect(radio("Fasted")).toBeDisabled();
    expect(radio("Intend")).toBeEnabled();
  });

  it("nifas: shows the nifas notice", async () => {
    await renderSheet({ excused: "nifas" });
    expect(screen.getByText(/Fasting isn't valid during nifas/)).toBeTruthy();
    expect(radio("Fasted")).toBeDisabled();
  });

  it.each(["sick", "travel"] as const)("%s: fasting is still allowed", async (excused) => {
    await renderSheet({ excused });
    expect(screen.getByText(/You can still log a fast if you choose/)).toBeTruthy();
    expect(radio("Fasted")).toBeEnabled();
  });

  it("shows hints and a refused-write error", async () => {
    await renderSheet({
      hints: ["voluntaryFasting.hint.ashuraCompanion"],
      error: "Couldn't log this day.",
    });
    expect(
      screen.getByText("Fast the 9th (Tasu'a) or the 11th together with Ashura."),
    ).toBeTruthy();
    expect(queryHostsByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Couldn't log this day.")).toBeTruthy();
  });

  it.each([
    ["Fasted", "fasted", "success"],
    ["Broke it", "broken", "warning"],
    ["Intend", "intended", "selection"],
  ] as const)("picking %s logs it, plays its haptic and closes", async (label, status, haptic) => {
    const { onSelect, onClose } = await renderSheet();
    await fireEvent.press(radio(label));
    expect(triggerHaptic).toHaveBeenCalledWith(haptic);
    expect(onSelect).toHaveBeenCalledWith(status);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open when the write was refused", async () => {
    const { onSelect, onClose } = await renderSheet();
    onSelect.mockResolvedValue(false);
    await fireEvent.press(radio("Fasted"));
    expect(onSelect).toHaveBeenCalledWith("fasted");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("marks the logged status and offers Clear", async () => {
    const { onSelect, onClose } = await renderSheet({ entry: entryOf("fasted") });
    expect(radio("Fasted")).toBeChecked();
    expect(radio("Intend")).not.toBeChecked();
    await fireEvent.press(screen.getByRole("button", { name: "Clear" }));
    expect(triggerHaptic).toHaveBeenCalledWith("selection");
    expect(onSelect).toHaveBeenCalledWith(null);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("with roza qaza owed: offers the qaza toggle, stays open after a pick, Done closes", async () => {
    const { onSelect, onClose, onToggleQaza } = await renderSheet({ rozaRemaining: 4 });
    expect(screen.getByText("Makes up one missed Ramadan day (4 still owed).")).toBeTruthy();
    await fireEvent.press(radio("Intend"));
    expect(onSelect).toHaveBeenCalledWith("intended");
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("switch", { name: "Count as a Qaza fast" }));
    expect(onToggleQaza).toHaveBeenCalledWith(true);
    await fireEvent.press(screen.getByText("Done"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the qaza toggle for an entry already counted as qaza (nothing owed now)", async () => {
    await renderSheet({
      entry: entryOf("fasted", { asQaza: true, qazaCounted: true }),
      rozaRemaining: 0,
    });
    expect(screen.getByRole("switch", { name: "Count as a Qaza fast" })).toBeChecked();
    expect(screen.getByText("Counted: one day was taken off your Qaza fasts.")).toBeTruthy();
  });

  it("read-only (TV): shows the logged status without controls", async () => {
    await renderSheet({ readOnly: true, entry: entryOf("broken"), rozaRemaining: 2 });
    expect(screen.getByText("Broken")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText("Count as a Qaza fast")).toBeNull();
  });

  it("has no alert without an error", async () => {
    await renderSheet();
    expect(queryHostsByRole("alert")).toHaveLength(0);
  });

  it("read-only without an entry shows only the ruling", async () => {
    await renderSheet({ readOnly: true });
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText("Intended")).toBeNull();
  });
});
