import { fireEvent, screen } from "@testing-library/react-native";

import { Breakpoints } from "@/constants/theme";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { usePlatform } from "@/test-support/platform";
import { queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";

import { type DuaOccasionChip, DuaOccasionChips } from "./dua-occasion-chips";

jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);

const CHIPS: DuaOccasionChip[] = [
  { key: "waking", label: "Upon waking up", count: 4 },
  { key: "sleep", label: "Before sleeping", count: 7 },
];

async function renderChips(selected: string | null = null) {
  const onSelect = jest.fn();
  const view = await renderWithTheme(
    <DuaOccasionChips chips={CHIPS} selected={selected} onSelect={onSelect} totalCount={11} />,
  );
  return { onSelect, view };
}

const chip = (name: string) => screen.getByRole("button", { name });
const isStrip = () => queryHostsByType("RCTScrollView").length > 0;

afterEach(resetMockWindowSize);

describe("DuaOccasionChips", () => {
  it("shows All with the total and one chip per occasion with its count", async () => {
    await renderChips();
    expect(chip("All, 11").props.accessibilityState).toMatchObject({ selected: true });
    expect(chip("Upon waking up, 4").props.accessibilityState).toMatchObject({ selected: false });
    expect(chip("Before sleeping, 7")).toBeTruthy();
  });

  it("selects an occasion, and All clears the filter", async () => {
    const { onSelect } = await renderChips();
    await fireEvent.press(chip("Before sleeping, 7"));
    expect(onSelect).toHaveBeenLastCalledWith("sleep");
    await fireEvent.press(chip("All, 11"));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("toggles the selected occasion back off", async () => {
    const { onSelect } = await renderChips("sleep");
    expect(chip("Before sleeping, 7").props.accessibilityState).toMatchObject({ selected: true });
    expect(chip("All, 11").props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(chip("Before sleeping, 7"));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("is a swipeable strip on a phone", async () => {
    await renderChips();
    expect(isStrip()).toBe(true);
    expect(screen.getByLabelText("Filter by occasion")).toBeTruthy();
  });

  it("wraps on a wide window", async () => {
    setMockWindowSize(Breakpoints.tablet);
    await renderChips();
    expect(isStrip()).toBe(false);
    expect(screen.getByLabelText("Filter by occasion")).toBeTruthy();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("wraps so every chip stays in the D-pad grid", async () => {
      await renderChips();
      expect(isStrip()).toBe(false);
    });
  });
});
