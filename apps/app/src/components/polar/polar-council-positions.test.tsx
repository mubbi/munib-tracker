import { fireEvent, screen, within } from "@testing-library/react-native";

import {
  POLAR_COUNCIL_IDS,
  PolarCouncilPositions,
} from "@/components/polar/polar-council-positions";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

/** Wide enough for two 200pt cells and the gap between them. */
const WIDE = 480;
const NARROW = 320;

const layout = (width: number) => ({ nativeEvent: { layout: { width, height: 400 } } });

const gridStyle = () => flattenStyle(screen.getByTestId("polar-councils").props.style);
const cellStyle = (id: string) =>
  flattenStyle(screen.getByTestId(`polar-council-${id}`).props.style);

describe("PolarCouncilPositions", () => {
  it("gives each council a cell with its citation and what it resolved", async () => {
    await renderWithTheme(<PolarCouncilPositions />);

    expect(POLAR_COUNCIL_IDS).toHaveLength(4);
    const mwl = within(screen.getByTestId("polar-council-mwl1406"));
    expect(mwl.getByText(/decision 6, 9th session \(1406 AH\)/)).toBeTruthy();
    expect(mwl.getByText(/^Between 45° and 48°/)).toBeTruthy();
  });

  it("stacks the councils before the grid has been measured", async () => {
    await renderWithTheme(<PolarCouncilPositions />);

    expect(gridStyle().flexDirection).toBeUndefined();
    for (const id of POLAR_COUNCIL_IDS) expect(cellStyle(id).flexBasis).toBeUndefined();
  });

  it("stacks the councils on a phone-width grid", async () => {
    await renderWithTheme(<PolarCouncilPositions />);
    await fireEvent(screen.getByTestId("polar-councils"), "layout", layout(NARROW));

    expect(gridStyle().flexDirection).toBeUndefined();
    expect(cellStyle("mwl1406").flexBasis).toBeUndefined();
  });

  it("puts two councils per row once each cell has room, and keeps them there on the same width", async () => {
    await renderWithTheme(<PolarCouncilPositions />);
    const grid = screen.getByTestId("polar-councils");

    await fireEvent(grid, "layout", layout(WIDE));
    expect(gridStyle()).toMatchObject({ flexDirection: "row", flexWrap: "wrap" });
    for (const id of POLAR_COUNCIL_IDS) expect(cellStyle(id).flexBasis).toBe("45%");

    await fireEvent(grid, "layout", layout(WIDE + 0.2));
    expect(gridStyle().flexDirection).toBe("row");

    await fireEvent(grid, "layout", layout(NARROW));
    expect(gridStyle().flexDirection).toBeUndefined();
  });
});
