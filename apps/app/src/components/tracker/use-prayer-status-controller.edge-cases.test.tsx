import type { PrayerId, PrayerStatus } from "@munib-tracker/shared/types";
import { getLocalDateString } from "@munib-tracker/shared/utils";
import { act } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import { PrayerStatusSheet } from "@/components/prayer-status-sheet";
import {
  type PrayerStatusController,
  usePrayerStatusController,
} from "@/components/tracker/use-prayer-status-controller";
import { PrayerRepository } from "@/db";
import { trackReviewInteraction } from "@/features/reviews/lib/reviewEngagementBridge";
import { lastProps } from "@/test-support/mock-calls";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/prayer-status-sheet", () => ({
  PrayerStatusSheet: jest.fn(() => null),
}));
jest.mock("@/features/reviews/lib/reviewEngagementBridge", () => ({
  trackReviewInteraction: jest.fn(),
}));

const mockRemind = jest.fn();
jest.mock("@/hooks/use-after-salah-adhkar-reminder", () => ({
  useAfterSalahAdhkarReminder: () => mockRemind,
}));

const mockUndo = {
  run: jest.fn(async (spec: { do: () => Promise<void> }) => {
    await spec.do();
  }),
};
jest.mock("@/hooks/use-undo-toast", () => ({ useUndoToast: () => mockUndo }));

const mockTracker = {
  date: "2026-11-30" as string,
  status: {} as Partial<Record<PrayerId, PrayerStatus>>,
  notes: {} as Partial<Record<PrayerId, string>>,
  jama: {} as Partial<Record<PrayerId, boolean>>,
  atMasjid: {} as Partial<Record<PrayerId, boolean>>,
  combined: {} as Partial<Record<PrayerId, string>>,
  actions: {
    setPrayerStatus: jest.fn(async () => undefined),
    setPrayerNotes: jest.fn(),
    setPrayerJama: jest.fn(),
    setPrayerCombinedOnDate: jest.fn(),
    setPrayerAtMasjidOnDate: jest.fn(),
  },
};
jest.mock("@/stores/tracker-store", () => ({
  useTrackerDate: () => mockTracker.date,
  useTodayPrayers: () => ({ status: mockTracker.status, notes: mockTracker.notes }),
  usePrayerJamaMap: () => mockTracker.jama,
  usePrayerAtMasjidMap: () => mockTracker.atMasjid,
  usePrayerCombinedMap: () => mockTracker.combined,
  useTrackerActions: () => mockTracker.actions,
}));

type SheetProps = ComponentProps<typeof PrayerStatusSheet>;
const sheetProps = () => lastProps(jest.mocked(PrayerStatusSheet)) as SheetProps;

let controller: PrayerStatusController;
function Harness() {
  controller = usePrayerStatusController();
  return <>{controller.sheet}</>;
}

const getLog = jest.spyOn(PrayerRepository, "getLog");

beforeEach(() => {
  jest.clearAllMocks();
  mockTracker.date = "2026-11-30";
  mockTracker.status = {};
  mockTracker.notes = {};
  mockTracker.jama = {};
  mockTracker.atMasjid = {};
  mockTracker.combined = {};
  getLog.mockResolvedValue(null);
});

afterAll(() => getLog.mockRestore());

describe("usePrayerStatusController — sheet wiring", () => {
  it("mounts no sheet until a Salah is opened", async () => {
    await renderWithTheme(<Harness />);
    expect(controller.sheet).toBeNull();
    expect(PrayerStatusSheet).not.toHaveBeenCalled();
  });

  it("passes defaults for a Salah with no state yet", async () => {
    await renderWithTheme(<Harness />);
    await act(async () => controller.open("asr"));
    const props = sheetProps();
    expect(props).toEqual(
      expect.objectContaining({
        visible: true,
        prayerId: "asr",
        currentStatus: "pending",
        currentNotes: undefined,
        isJama: false,
        combined: null,
        atMasjid: false,
        returnFocusRef: undefined,
        undo: mockUndo,
      }),
    );
    expect(props.prayerLabel).toEqual(expect.any(String));
  });

  it("passes the Salah's stored state and the return-focus ref", async () => {
    mockTracker.status = { maghrib: "completed" };
    mockTracker.notes = { maghrib: "calm" };
    mockTracker.jama = { maghrib: true };
    mockTracker.atMasjid = { maghrib: true };
    mockTracker.combined = { maghrib: "jam_taqdim" };
    const focusRef = { current: { focus: jest.fn() } };
    await renderWithTheme(<Harness />);
    await act(async () => controller.open("maghrib", focusRef));

    expect(sheetProps()).toEqual(
      expect.objectContaining({
        currentStatus: "completed",
        currentNotes: "calm",
        isJama: true,
        combined: "jam_taqdim",
        atMasjid: true,
        returnFocusRef: focusRef,
      }),
    );
  });

  it("routes the sheet's detail callbacks to the tracker actions", async () => {
    await renderWithTheme(<Harness />);
    await act(async () => controller.open("isha"));
    const props = sheetProps();
    const today = getLocalDateString();

    props.onToggleJama?.(true);
    expect(mockTracker.actions.setPrayerJama).toHaveBeenCalledWith("isha", true);
    props.onSetCombined?.("jam_takhir" as never);
    expect(mockTracker.actions.setPrayerCombinedOnDate).toHaveBeenCalledWith(
      today,
      "isha",
      "jam_takhir",
    );
    props.onToggleAtMasjid?.("masjid-1" as never);
    expect(mockTracker.actions.setPrayerAtMasjidOnDate).toHaveBeenCalledWith(
      today,
      "isha",
      "masjid-1",
    );
    props.onSaveNotes?.("note");
    expect(mockTracker.actions.setPrayerNotes).toHaveBeenCalledWith("isha", "note");
  });

  it("keeps the last Salah mounted (hidden) after closing so it can animate out", async () => {
    await renderWithTheme(<Harness />);
    await act(async () => controller.open("fajr"));
    await act(async () => sheetProps().onClose());

    expect(sheetProps()).toEqual(expect.objectContaining({ visible: false, prayerId: "fajr" }));
  });

  it("marks a debt status from the sheet through the undo toast", async () => {
    mockTracker.status = { dhuhr: "completed" };
    await renderWithTheme(<Harness />);
    await act(async () => controller.open("dhuhr"));
    await act(async () => sheetProps().onSelect("qaza", { addToQaza: true }));

    expect(mockUndo.run).toHaveBeenCalledWith(
      expect.objectContaining({ messageKey: "tracker.statusMarkedToast", type: "info" }),
    );
    expect(mockTracker.actions.setPrayerStatus).toHaveBeenCalledWith("dhuhr", "qaza", {
      addToQaza: true,
    });
    expect(trackReviewInteraction).toHaveBeenCalledWith("mark_prayer");
    expect(mockRemind).toHaveBeenCalledWith("dhuhr", "completed", "qaza");
  });

  it("marks directly (no toast) when the debt status is unchanged", async () => {
    mockTracker.status = { dhuhr: "missed" };
    await renderWithTheme(<Harness />);
    await act(async () => controller.open("dhuhr"));
    await act(async () => sheetProps().onSelect("missed"));

    expect(mockUndo.run).not.toHaveBeenCalled();
    expect(mockTracker.actions.setPrayerStatus).toHaveBeenCalledWith("dhuhr", "missed", undefined);
    expect(trackReviewInteraction).not.toHaveBeenCalled();
  });

  it("does not count a reset to pending as a review interaction", async () => {
    await renderWithTheme(<Harness />);
    await act(async () => controller.open("asr"));
    await act(async () => sheetProps().onSelect("pending"));
    expect(mockTracker.actions.setPrayerStatus).toHaveBeenCalledWith("asr", "pending", undefined);
    expect(trackReviewInteraction).not.toHaveBeenCalled();
    expect(mockRemind).toHaveBeenCalledWith("asr", "pending", "pending");
  });
});

describe("usePrayerStatusController — quickSelect", () => {
  it("marks a pending Salah completed without reading its log", async () => {
    await renderWithTheme(<Harness />);
    await act(() => controller.quickSelect("fajr", "completed"));

    expect(getLog).not.toHaveBeenCalled();
    expect(mockTracker.actions.setPrayerStatus).toHaveBeenCalledWith(
      "fajr",
      "completed",
      undefined,
    );
    expect(mockRemind).toHaveBeenCalledWith("fajr", "pending", "completed");
  });

  it("restores a debt as not-added when nothing was remembered", async () => {
    await renderWithTheme(<Harness />);
    await act(() => controller.quickSelect("fajr", "missed"));
    expect(mockTracker.actions.setPrayerStatus).toHaveBeenCalledWith("fajr", "missed", {
      addToQaza: false,
    });
  });

  it.each([
    ["no log", null, false],
    ["a log that added debt", { qazaDebtAdded: true }, true],
    ["a log that added no debt", { qazaDebtAdded: false }, false],
    ["a legacy log without the flag", {}, true],
  ])("remembers the unwound debt from %s", async (_label, log, remembered) => {
    mockTracker.status = { asr: "qaza" };
    getLog.mockResolvedValue(log as never);
    await renderWithTheme(<Harness />);
    await act(() => controller.quickSelect("asr", "completed"));
    expect(getLog).toHaveBeenCalledWith("asr", "2026-11-30");

    await act(() => controller.quickSelect("asr", "qaza"));
    expect(mockTracker.actions.setPrayerStatus).toHaveBeenLastCalledWith("asr", "qaza", {
      addToQaza: remembered,
    });
  });

  it("falls back to today's date when the tracker has none", async () => {
    mockTracker.date = "";
    mockTracker.status = { isha: "missed" };
    await renderWithTheme(<Harness />);
    await act(() => controller.quickSelect("isha", "completed"));
    expect(getLog).toHaveBeenCalledWith("isha", getLocalDateString());
  });

  it("forgets a remembered debt once a sheet choice supersedes it", async () => {
    mockTracker.status = { asr: "missed" };
    getLog.mockResolvedValue({ qazaDebtAdded: true } as never);
    await renderWithTheme(<Harness />);
    await act(() => controller.quickSelect("asr", "completed"));
    await act(async () => controller.open("asr"));
    await act(async () => sheetProps().onSelect("completed"));

    await act(() => controller.quickSelect("asr", "missed"));
    expect(mockTracker.actions.setPrayerStatus).toHaveBeenLastCalledWith("asr", "missed", {
      addToQaza: false,
    });
  });
});
