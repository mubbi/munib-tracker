import type { CoachContext, CoachHistory, CoachReport } from "@munib-tracker/shared/types";
import { emptyCoachHistory, getLocalDateString } from "@munib-tracker/shared/utils";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { loadCoachContext } from "@/lib/coach/load-context";
import { captureAppException } from "@/lib/sentry";
import { coachHistoryStore } from "@/stores/coach-history-store";
import { deferred } from "@/test-support/async";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

import { useCoachReport } from "./use-coach-report";

jest.mock("@/lib/coach/load-context", () => ({ loadCoachContext: jest.fn() }));
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));

const mockBuildReport = jest.fn();
const mockRecordReport = jest.fn();
jest.mock("@munib-tracker/shared/utils", () => ({
  ...jest.requireActual("@munib-tracker/shared/utils"),
  buildCoachWeekReport: (...args: unknown[]) => mockBuildReport(...args),
  recordCoachReport: (...args: unknown[]) => mockRecordReport(...args),
}));

const loadContext = jest.mocked(loadCoachContext);
const captureException = jest.mocked(captureAppException);

const CONTEXT = { marker: "ctx-1" } as unknown as CoachContext;
const REPORT = { marker: "report-1" } as unknown as CoachReport;

function setHistory(isReady: boolean, data: CoachHistory = emptyCoachHistory()) {
  coachHistoryStore.setState({ data, isReady });
}

const originalApply = coachHistoryStore.getState().apply;
const originalLoad = coachHistoryStore.getState().load;
const mockApply = jest.fn(async (_fn: (data: CoachHistory) => CoachHistory) => undefined);

beforeEach(async () => {
  jest.clearAllMocks();
  mockBuildReport.mockReturnValue(REPORT);
  mockRecordReport.mockImplementation((data: CoachHistory) => data);
  setHistory(true);
  coachHistoryStore.setState({ apply: mockApply, load: originalLoad });
  await resetPreferences();
});

afterAll(() => {
  coachHistoryStore.setState({ apply: originalApply, load: originalLoad });
});

describe("useCoachReport", () => {
  it("stays idle when disabled", async () => {
    const { result } = await renderHook(() => useCoachReport({ enabled: false }));

    expect(loadContext).not.toHaveBeenCalled();
    expect(result.current.report).toBeNull();
    expect(result.current.context).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.window.weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("loads the week's context and builds the report from history (defaults)", async () => {
    loadContext.mockResolvedValue(CONTEXT);
    const { result } = await renderHook(() => useCoachReport());

    expect(loadContext).toHaveBeenCalledWith(result.current.window.weekStart, getLocalDateString());
    await waitFor(() => expect(result.current.report).toBe(REPORT));
    expect(result.current.context).toBe(CONTEXT);
    expect(result.current.loading).toBe(false);
    expect(mockBuildReport).toHaveBeenCalledWith(CONTEXT, emptyCoachHistory());
    // Read-only by default: nothing is recorded.
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("keeps loading until coach history is ready", async () => {
    setHistory(false);
    const load = jest.fn(async () => undefined);
    coachHistoryStore.setState({ load });
    loadContext.mockResolvedValue(CONTEXT);
    const { result } = await renderHook(() => useCoachReport());
    expect(load).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(result.current.context).toBe(CONTEXT));
    expect(result.current.report).toBeNull();
    expect(result.current.loading).toBe(true);
    expect(mockBuildReport).not.toHaveBeenCalled();

    await act(async () => setHistory(true));
    expect(result.current.report).toBe(REPORT);
  });

  it("records the shown report when asked to", async () => {
    loadContext.mockResolvedValue(CONTEXT);
    const { result } = await renderHook(() => useCoachReport({ record: true }));

    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    expect(result.current.report).toBe(REPORT);

    const history = emptyCoachHistory();
    const transform = mockApply.mock.calls[0]?.[0];
    expect(transform?.(history)).toBe(history);
    expect(mockRecordReport).toHaveBeenCalledWith(history, REPORT);
  });

  it("reports a context load failure without leaking user content", async () => {
    const error = new Error("boom");
    loadContext.mockRejectedValue(error);
    const { result } = await renderHook(() => useCoachReport());

    await waitFor(() =>
      expect(captureException).toHaveBeenCalledWith(error, {
        tags: { area: "coach", phase: "context" },
      }),
    );
    expect(result.current.context).toBeNull();
    expect(result.current.loading).toBe(true);
  });

  it("ignores a stale context load after the excused period changes", async () => {
    const first = deferred<CoachContext>();
    const second = deferred<CoachContext>();
    loadContext.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = await renderHook(() => useCoachReport());

    await setPreferences({ activeExcusedReason: "travel" });
    expect(loadContext).toHaveBeenCalledTimes(2);

    const fresh = { marker: "ctx-2" } as unknown as CoachContext;
    await act(async () => {
      first.resolve(CONTEXT);
      await first.promise;
    });
    expect(result.current.context).toBeNull();

    await act(async () => {
      second.resolve(fresh);
      await second.promise;
    });
    expect(result.current.context).toBe(fresh);
  });
});
