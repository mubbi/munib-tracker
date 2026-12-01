import { act, fireEvent, screen } from "@testing-library/react-native";

import i18n from "@/i18n";
import type { FocusWindow } from "@/lib/focus-lock/plan";
import { GENTLE_HOLD_MS } from "@/lib/focus-lock/prefs";
import { renderWithProviders } from "@/test-support/render";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";

import { FocusSoftPrompt, holdProgress } from "./focus-soft-prompt";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

const t = i18n.t.bind(i18n);

function makeWindow(): FocusWindow {
  const start = new Date("2026-11-24T12:30:00.000Z");
  return {
    id: "2026-11-24:dhuhr",
    date: "2026-11-24",
    prayers: ["dhuhr"],
    start,
    end: new Date(start.getTime() + 20 * 60_000),
    anchor: "adhan",
  };
}

async function renderPrompt(
  mode: "gentle" | "firm" | "strict" = "gentle",
  {
    window = makeWindow(),
    emergencyLeft = 2,
  }: { window?: FocusWindow; emergencyLeft?: number } = {},
) {
  const onUnlock = jest.fn();
  const onDismiss = jest.fn();
  await renderWithProviders(
    <FocusSoftPrompt
      window={window}
      mode={mode}
      emergencyLeft={emergencyLeft}
      onUnlock={onUnlock}
      onDismiss={onDismiss}
    />,
  );
  return { onUnlock, onDismiss };
}

describe("holdProgress", () => {
  it("fills from 0 to 1 over the gentle hold and clamps", () => {
    expect(holdProgress(null, 5000)).toBe(0);
    expect(holdProgress(1000, 1000 + GENTLE_HOLD_MS / 2)).toBeCloseTo(0.5);
    expect(holdProgress(1000, 1000 + GENTLE_HOLD_MS * 2)).toBe(1);
    expect(holdProgress(1000, 500)).toBe(0);
  });
});

describe("FocusSoftPrompt", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("gentle: shows a filling bar while holding and unlocks on the long press", async () => {
    jest.useFakeTimers();
    const { onUnlock } = await renderPrompt("gentle");
    const hold = screen.getByRole("button", { name: t("focusLock.shield.prayNow") });
    expect(screen.queryByTestId("focus-hold-progress")).toBeNull();

    await act(async () => {
      await fireEvent(hold, "pressIn");
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("focus-hold-progress")).toBeTruthy();

    await act(async () => {
      await fireEvent(hold, "pressOut");
    });
    expect(screen.queryByTestId("focus-hold-progress")).toBeNull();
    expect(onUnlock).not.toHaveBeenCalled();

    await act(async () => {
      await fireEvent(hold, "longPress");
    });
    expect(onUnlock).toHaveBeenCalledWith("holdPrayNow");
  });

  it("gentle: screen readers can unlock from the actions menu", async () => {
    const { onUnlock } = await renderPrompt("gentle");
    await act(async () => {
      await fireEvent(screen.getByTestId("focus-hold-unlock"), "accessibilityAction", {
        nativeEvent: { actionName: "longpress" },
      });
    });
    expect(onUnlock).toHaveBeenCalledWith("holdPrayNow");
  });

  it("firm: no hold-to-unlock, marking the Salah is the way out", async () => {
    await renderPrompt("firm");
    expect(screen.queryByTestId("focus-hold-unlock")).toBeNull();
    expect(screen.getByText(t("focusLock.soft.markPrayed"))).toBeTruthy();
  });
});

describe("FocusSoftPrompt — unlock paths", () => {
  const setPrayerStatus = jest.fn(async () => {});
  afterEach(() => {
    setPrayerStatus.mockClear();
    restoreTrackerStore();
  });

  async function seedStatus(status: Record<string, string>) {
    await seedTrackerStore({
      prayerStatus: status as never,
      setPrayerStatus: setPrayerStatus as never,
    });
  }

  it("'I've prayed' marks the window's Salah completed, then unlocks", async () => {
    await seedStatus({ dhuhr: "pending" });
    const { onUnlock } = await renderPrompt("strict");
    await fireEvent.press(screen.getByText(t("focusLock.soft.markPrayed")));
    expect(setPrayerStatus).toHaveBeenCalledWith("dhuhr", "completed");
    expect(onUnlock).toHaveBeenCalledWith("markedPrayed");
  });

  it("Jumu'ah marks Dhuhr", async () => {
    await seedStatus({ dhuhr: "pending" });
    const { onUnlock } = await renderPrompt("strict", {
      window: { ...makeWindow(), id: "2026-11-27:jumuah", prayers: ["jumuah"] },
    });
    await fireEvent.press(screen.getByText(t("focusLock.soft.markPrayed")));
    expect(setPrayerStatus).toHaveBeenCalledWith("dhuhr", "completed");
    expect(onUnlock).toHaveBeenCalledWith("markedPrayed");
  });

  it("an already-completed Salah is not re-marked", async () => {
    await seedStatus({ dhuhr: "completed" });
    const { onUnlock } = await renderPrompt("strict");
    await fireEvent.press(screen.getByText(t("focusLock.soft.markPrayed")));
    expect(setPrayerStatus).not.toHaveBeenCalled();
    expect(onUnlock).toHaveBeenCalledWith("markedPrayed");
  });

  it("offers a counted emergency unlock while some are left", async () => {
    const { onUnlock } = await renderPrompt("strict", { emergencyLeft: 2 });
    await fireEvent.press(screen.getByText(t("focusLock.shield.emergency", { count: 2 })));
    expect(onUnlock).toHaveBeenCalledWith("emergency");
  });

  it("hides the emergency unlock when none are left today", async () => {
    await renderPrompt("strict", { emergencyLeft: 0 });
    expect(screen.queryByText(t("focusLock.shield.emergency", { count: 0 }))).toBeNull();
  });

  it("'Not now' dismisses", async () => {
    const { onDismiss } = await renderPrompt("firm");
    await fireEvent.press(screen.getByText(t("focusLock.soft.notNow")));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("ignores other accessibility actions on the hold button", async () => {
    const { onUnlock } = await renderPrompt("gentle");
    await act(async () => {
      await fireEvent(screen.getByTestId("focus-hold-unlock"), "accessibilityAction", {
        nativeEvent: { actionName: "activate" },
      });
    });
    expect(onUnlock).not.toHaveBeenCalled();
  });
});
