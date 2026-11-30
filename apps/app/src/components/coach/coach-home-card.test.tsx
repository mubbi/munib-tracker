import type { CoachHistory, CoachReport } from "@munib-tracker/shared/types";
import { fireEvent, renderHook, screen } from "@testing-library/react-native";

import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

const mockUseCoachReport = jest.fn();
const mockApply = jest.fn(async (_fn: (h: CoachHistory) => CoachHistory) => undefined);
let mockHistory: Partial<CoachHistory> = {};

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/hooks/use-coach-report", () => ({
  useCoachReport: (opts: unknown) => mockUseCoachReport(opts),
}));
jest.mock("@/stores/coach-history-store", () => ({
  useCoachHistory: () => mockHistory,
  coachHistoryStore: { getState: () => ({ apply: mockApply }) },
}));

import { CoachHomeCard, useCoachHomeCard } from "./coach-home-card";

function report(overrides: Partial<CoachReport> = {}): CoachReport {
  return {
    weekStart: "2026-11-22",
    weekEnd: "2026-11-28",
    mode: "normal",
    insights: [],
    microGoal: null,
    lastGoal: null,
    ...overrides,
  } as CoachReport;
}

beforeEach(() => {
  resetExpoRouterMock();
  resetToastMock();
  mockApply.mockClear();
  mockUseCoachReport.mockReset();
  mockHistory = {};
});

describe("useCoachHomeCard", () => {
  const onPlatform = usePlatformSwitch();

  async function hook(enabled: boolean) {
    const { result } = await renderHook(() => useCoachHomeCard(enabled));
    return result.current;
  }

  it("returns this week's report", async () => {
    const r = report();
    mockUseCoachReport.mockReturnValue({ report: r });
    expect(await hook(true)).toBe(r);
    expect(mockUseCoachReport).toHaveBeenCalledWith({ enabled: true });
  });

  it("is null when hidden in Customize home", async () => {
    mockUseCoachReport.mockReturnValue({ report: report() });
    expect(await hook(false)).toBeNull();
    expect(mockUseCoachReport).toHaveBeenCalledWith({ enabled: false });
  });

  it("is null on TV", async () => {
    onPlatform({ isTV: true });
    mockUseCoachReport.mockReturnValue({ report: report() });
    expect(await hook(true)).toBeNull();
    expect(mockUseCoachReport).toHaveBeenCalledWith({ enabled: false });
  });

  it("is null before a report exists or when the week was quiet", async () => {
    mockUseCoachReport.mockReturnValue({ report: null });
    expect(await hook(true)).toBeNull();
    mockUseCoachReport.mockReturnValue({ report: report({ mode: "quiet" }) });
    expect(await hook(true)).toBeNull();
  });

  it("stays hidden for the snoozed week only", async () => {
    mockHistory = { snoozedWeek: "2026-11-22" };
    mockUseCoachReport.mockReturnValue({ report: report() });
    expect(await hook(true)).toBeNull();
    const next = report({ weekStart: "2026-11-29" });
    mockUseCoachReport.mockReturnValue({ report: next });
    expect(await hook(true)).toBe(next);
  });
});

describe("CoachHomeCard", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("opens the weekly coach", async () => {
    await renderWithTheme(<CoachHomeCard report={report()} />);
    await fireEvent.press(
      screen.getByLabelText("Your weekly reflection. Ready: a few kind steps from your week"),
    );
    expect(mockRouter.push).toHaveBeenCalledWith("/coach");
  });

  it("uses the rest copy in an excused week", async () => {
    await renderWithTheme(<CoachHomeCard report={report({ mode: "excused" })} />);
    expect(screen.getByText("Rest and return — your streak is safe")).toBeTruthy();
  });

  it("snoozes the card for this week", async () => {
    jest.useFakeTimers({ now: new Date("2026-11-24T10:00:00.000Z") });
    await renderWithTheme(<CoachHomeCard report={report()} />);
    await fireEvent.press(screen.getByText("Hide until next week"));
    expect(mockToast.info).toHaveBeenCalledWith(
      "The card will come back with next week's reflection.",
    );
    const updater = mockApply.mock.calls[0]?.[0];
    const next = updater?.({} as CoachHistory);
    expect(next?.snoozedWeek).toBe("2026-11-22");
  });
});
