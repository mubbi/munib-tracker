import { fireEvent, screen } from "@testing-library/react-native";

import { ExcusedDayCompact, ExcusedDayPicker } from "@/components/excused-day-picker";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

type Props = Parameters<typeof ExcusedDayPicker>[0];

const setDayExcused = jest.fn(async () => {});
const renderPicker = (props: Props = {}) => renderWithTheme(<ExcusedDayPicker {...props} />);
const chip = (label: string) => screen.getByRole("button", { name: label });

beforeEach(async () => {
  resetExpoRouterMock();
  setDayExcused.mockClear();
  await seedTrackerStore({ excusedReason: null, setDayExcused });
});
afterEach(restoreTrackerStore);

describe("ExcusedDayPicker (tracker store)", () => {
  it("offers each excused reason with a hint", async () => {
    await renderPicker();

    expect(["Hayd", "Nifas", "Illness", "Travel"].map(chip)).toHaveLength(4);
  });

  it("sends nifas to the hayd guide (it covers nifas)", async () => {
    await renderPicker();

    await fireEvent.press(chip("Nifas"));

    expect(mockRouter.push).toHaveBeenCalledWith("/hayd");
  });

  it("opens the reason's guide to start an excused period", async () => {
    await renderPicker();

    await fireEvent.press(chip("Travel"));

    expect(mockRouter.push).toHaveBeenCalledWith("/travel");
  });

  it("ends the active excused period", async () => {
    await seedTrackerStore({ excusedReason: "sick" });
    await renderPicker();

    expect(chip("Illness").props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(chip("Illness"));

    expect(setDayExcused).toHaveBeenCalledWith(null);
  });
});

describe("ExcusedDayPicker (controlled)", () => {
  it.each([
    [null, "Hayd", "hayd"],
    ["hayd", "Hayd", null],
  ] as const)("with %s selected, pressing %s reports %s", async (excusedReason, label, next) => {
    const onExcusedChange = jest.fn();
    await renderPicker({ excusedReason, onExcusedChange });

    await fireEvent.press(chip(label));

    expect(onExcusedChange).toHaveBeenCalledWith(next);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("asks the two qasr questions before reporting travel (§4.1.4)", async () => {
    const onExcusedChange = jest.fn();
    await renderPicker({ excusedReason: null, onExcusedChange });

    await fireEvent.press(chip("Travel"));

    expect(onExcusedChange).not.toHaveBeenCalled();
    expect(screen.getByText("Are you a traveler?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Turn on travel mode"));

    expect(onExcusedChange).toHaveBeenCalledWith("travel");
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("ends a travel day directly, without the questions", async () => {
    const onExcusedChange = jest.fn();
    await renderPicker({ excusedReason: "travel", onExcusedChange });

    await fireEvent.press(chip("Travel"));

    expect(onExcusedChange).toHaveBeenCalledWith(null);
    expect(screen.queryByText("Are you a traveler?")).toBeNull();
  });

  it("treats a missing reason as none", async () => {
    await renderPicker({ onExcusedChange: jest.fn() });

    expect(chip("Travel").props.accessibilityState).toEqual({ selected: false });
  });
});

describe("ExcusedDayPicker variants", () => {
  it("renders inline with its own title", async () => {
    await renderPicker({ variant: "inline" });

    expect(screen.getByText("Excused day")).toBeTruthy();
  });
});

describe("ExcusedDayCompact (home)", () => {
  const renderCompact = () => renderWithTheme(<ExcusedDayCompact />);

  it("keeps the reasons behind one Choose row with a short hint", async () => {
    await renderCompact();

    expect(
      screen.getByText("Hayd, illness or travel? Pause tracking — your streak is held."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Travel" })).toBeNull();
  });

  it("opens the reasons in a sheet and routes to the reason's guide", async () => {
    await renderCompact();

    await fireEvent.press(chip("Excused day"));
    await fireEvent.press(chip("Nifas"));

    expect(mockRouter.push).toHaveBeenCalledWith("/hayd");
  });

  it("names the active period and resumes it", async () => {
    await seedTrackerStore({ excusedReason: "travel" });
    await renderCompact();

    expect(screen.getByText("Travel")).toBeTruthy();
    expect(screen.queryByText("Choose")).toBeNull();
    await fireEvent.press(chip("Resume"));

    expect(setDayExcused).toHaveBeenCalledWith(null);
  });
});

describe("ExcusedDayPicker on TV", () => {
  usePlatform({ isTV: true });

  it("keeps the selected chip distinct from focus", async () => {
    await renderPicker({ excusedReason: "travel", onExcusedChange: jest.fn() });

    expect(chip("Travel").props.accessibilityState).toEqual({ selected: true });
  });
});
