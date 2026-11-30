import { fireEvent, screen } from "@testing-library/react-native";

import i18n from "@/i18n";
import type { FocusWindow } from "@/lib/focus-lock/plan";
import { formatPrayerTime } from "@/lib/prayer-times";
import { preferencesStore } from "@/stores/preferences-store";
import { makeFocusPrefs } from "@/test-support/focus-lock";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { FocusActiveChip } from "./focus-active-chip";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const WINDOW: FocusWindow = {
  id: "2026-11-30:dhuhr",
  date: "2026-11-30",
  prayers: ["dhuhr"],
  start: new Date("2026-11-30T12:30:00.000Z"),
  end: new Date("2026-11-30T13:20:00.000Z"),
  anchor: "adhan",
};

const mockPlan: { prefs: ReturnType<typeof makeFocusPrefs>; active: FocusWindow | null } = {
  prefs: makeFocusPrefs(),
  active: WINDOW,
};
jest.mock("@/hooks/use-focus-lock", () => ({ useFocusPlan: () => mockPlan }));

/** The label in the user's own clock format (whatever the providers hydrated). */
const chipLabel = () =>
  i18n.t("focusLock.chip", {
    time: formatPrayerTime(WINDOW.end, preferencesStore.getState().prefs.timeFormat),
  });

beforeEach(() => {
  resetExpoRouterMock();
  mockPlan.prefs = makeFocusPrefs();
  mockPlan.active = WINDOW;
});

describe("FocusActiveChip", () => {
  const onPlatform = usePlatformSwitch();

  it("shows when the window ends and opens the focus-lock hub", async () => {
    await renderWithTheme(<FocusActiveChip />);
    const chip = screen.getByRole("button", { name: chipLabel() });
    expect(screen.getByText(chipLabel())).toBeTruthy();
    await fireEvent.press(chip);
    expect(mockRouter.push).toHaveBeenCalledWith("/focus-lock");
  });

  it("renders nothing outside a window", async () => {
    mockPlan.active = null;
    await renderWithTheme(<FocusActiveChip />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing while focus lock is off", async () => {
    mockPlan.prefs = makeFocusPrefs({ enabled: false });
    await renderWithTheme(<FocusActiveChip />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing on TV", async () => {
    onPlatform({ isTV: true });
    await renderWithTheme(<FocusActiveChip />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
