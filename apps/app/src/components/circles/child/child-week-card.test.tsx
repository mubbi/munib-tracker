import { formatShortDate } from "@munib-tracker/shared/utils";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { ChildWeekCard } from "@/components/circles/child/child-week-card";
import { clearSignal, putRestDay } from "@/lib/circles/api";
import { useCircleMutation, useCircleSignals, useFardStatusLog } from "@/lib/circles/hooks";
import { makeFardSignal, makeRestDaySignal } from "@/test-support/circles";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/circles/hooks", () => ({
  useCircleSignals: jest.fn(),
  useFardStatusLog: jest.fn(),
  useCircleMutation: jest.fn(),
}));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  putRestDay: jest.fn(async () => undefined),
  clearSignal: jest.fn(async () => undefined),
}));

const TODAY = "2026-11-24";
const YESTERDAY = "2026-11-23";

const toggle = jest.fn(async () => undefined);

beforeEach(() => {
  resetToastMock();
  toggle.mockClear();
  jest.mocked(putRestDay).mockClear();
  jest.mocked(clearSignal).mockClear();
  jest.mocked(useFardStatusLog).mockReturnValue({ toggle } as never);
  // The real hook's mutationFn, with a fixed token, so the card's API calls are observable.
  jest.mocked(useCircleMutation).mockImplementation(
    (fn) =>
      ({
        mutateAsync: (vars: unknown) => fn("tok", vars as never),
        isPending: false,
      }) as never,
  );
});

async function renderWeek(signals: ReturnType<typeof makeFardSignal>[] | undefined) {
  jest.mocked(useCircleSignals).mockReturnValue({ data: signals } as never);
  await renderWithTheme(<ChildWeekCard circleId="c-fam" childId="child-1" today={TODAY} />);
}

describe("ChildWeekCard", () => {
  it("lists the last 7 days newest first, labelling today", async () => {
    await renderWeek(undefined);
    const titles = screen.getAllByRole("switch").map((s) => s.props.accessibilityLabel);
    expect(titles).toEqual([
      "Today",
      formatShortDate(YESTERDAY),
      formatShortDate("2026-11-22"),
      formatShortDate("2026-11-21"),
      formatShortDate("2026-11-20"),
      formatShortDate("2026-11-19"),
      formatShortDate("2026-11-18"),
    ]);
    expect(jest.mocked(useCircleSignals)).toHaveBeenCalledWith("c-fam", "2026-11-18", TODAY);
    // Prayer names appear only under today's dots.
    expect(screen.getAllByText("Fajr")).toHaveLength(1);
  });

  it("shows the child's logged fard and rest days (ignoring other members)", async () => {
    await renderWeek([
      makeFardSignal("child-1", TODAY, { fajr: true }),
      makeRestDaySignal("child-1", YESTERDAY),
      makeRestDaySignal("someone-else", TODAY),
    ]);
    const [today, yesterday] = screen.getAllByRole("switch");
    expect(today.props.accessibilityState).toMatchObject({ checked: false });
    expect(yesterday.props.accessibilityState).toMatchObject({ checked: true });
    const fajr = screen.getAllByRole("checkbox", { name: "Fajr" });
    expect(fajr[0].props.accessibilityState).toMatchObject({ checked: true });
    expect(fajr[1].props.accessibilityState).toMatchObject({ checked: false });
  });

  it("marks a rest day for the child", async () => {
    await renderWeek([]);
    await fireEvent.press(screen.getByLabelText("Today"));
    await waitFor(() =>
      expect(putRestDay).toHaveBeenCalledWith("tok", "c-fam", { date: TODAY, memberId: "child-1" }),
    );
    expect(clearSignal).not.toHaveBeenCalled();
  });

  it("clears an existing rest day", async () => {
    await renderWeek([makeRestDaySignal("child-1", YESTERDAY)]);
    await fireEvent.press(screen.getByLabelText(formatShortDate(YESTERDAY)));
    await waitFor(() =>
      expect(clearSignal).toHaveBeenCalledWith("tok", "c-fam", "rest_day", YESTERDAY, "child-1"),
    );
    expect(putRestDay).not.toHaveBeenCalled();
  });

  it("logs a fard on the child's behalf for that day", async () => {
    await renderWeek([]);
    await fireEvent.press(screen.getAllByRole("checkbox", { name: "Asr" })[1]);
    await waitFor(() => expect(toggle).toHaveBeenCalledWith("child-1", YESTERDAY, "asr"));
  });

  it("toasts a failed write instead of throwing", async () => {
    jest.mocked(putRestDay).mockRejectedValueOnce(new Error("boom"));
    await renderWeek([]);
    await fireEvent.press(screen.getByLabelText("Today"));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
  });
});
