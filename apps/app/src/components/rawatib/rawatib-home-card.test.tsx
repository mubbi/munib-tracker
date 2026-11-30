import type { ExcusedReason } from "@munib-tracker/shared/types";
import { fireEvent, renderHook, screen } from "@testing-library/react-native";

import { RawatibHomeCard, useRawatibHomeVisible } from "@/components/rawatib/rawatib-home-card";
import { defined } from "@/test-support/assert";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { queryHostsByRole } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";
import { flattenStyle } from "@/test-support/style";

const mockState = { enabled: true, done: 4, target: 12 };

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/hooks/use-rawatib", () => ({
  useRawatibConfig: () => ({ enabled: mockState.enabled }),
  useTodayRawatibProgress: () => ({ done: mockState.done, target: mockState.target }),
}));

beforeEach(() => {
  resetExpoRouterMock();
  mockState.enabled = true;
  mockState.done = 4;
  mockState.target = 12;
});

afterEach(() => restoreTrackerStore());

describe("useRawatibHomeVisible", () => {
  it.each<[string, boolean, string | null, boolean]>([
    ["enabled, no excuse", true, null, true],
    ["enabled while travelling", true, "travel", true],
    ["enabled on a hayd day", true, "hayd", false],
    ["enabled on a nifas day", true, "nifas", false],
    ["turned off", false, null, false],
  ])("%s → %s", async (_name, enabled, excused, expected) => {
    mockState.enabled = enabled;
    await seedTrackerStore({ excusedReason: excused as ExcusedReason | null });
    const { result } = await renderHook(() => useRawatibHomeVisible());
    expect(result.current).toBe(expected);
  });
});

describe("RawatibHomeCard", () => {
  it("shows today's progress and opens the tracker's rawatib section", async () => {
    await renderWithTheme(<RawatibHomeCard />);

    const card = screen.getByLabelText("Sunnah rawatib, 4 / 12 rakahs");
    expect(
      defined(queryHostsByRole("progressbar")[0], "progress bar").props.accessibilityValue,
    ).toMatchObject({ now: 33 });
    await fireEvent.press(card);
    expect(mockRouter.push).toHaveBeenCalledWith("/tracker?focus=rawatib");
  });

  it("tints the label success and caps the bar once the target is met", async () => {
    const view = await renderWithTheme(<RawatibHomeCard />);
    const pendingColor = flattenStyle(screen.getByText("4 / 12 rakahs").props.style).color;

    mockState.done = 14;
    await view.rerender(<RawatibHomeCard />);
    const doneColor = flattenStyle(screen.getByText("14 / 12 rakahs").props.style).color;

    expect(doneColor).toBeDefined();
    expect(doneColor).not.toBe(pendingColor);
    expect(
      defined(queryHostsByRole("progressbar")[0], "progress bar").props.accessibilityValue,
    ).toMatchObject({ now: 100 });
  });
});
