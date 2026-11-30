import { fireEvent, screen } from "@testing-library/react-native";

import { BrowseTile } from "@/components/ui/browse-tile";
import { pressableProps } from "@/test-support/fiber";
import { usePlatform } from "@/test-support/platform";
import { queryHostsByRole } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";

type TileProps = Parameters<typeof BrowseTile>[0];

const HUE = { icon: "#123456", soft: "#abcdef", border: "#fedcba" } as TileProps["hue"];

function renderTile(props: Partial<TileProps> = {}) {
  const onPress = props.onPress ?? jest.fn();
  return {
    onPress,
    view: renderWithTheme(
      <BrowseTile icon="star" label="Morning" hue={HUE} {...props} onPress={onPress} />,
    ),
  };
}

// The bar is a non-`accessible` View inside the tile button, so RNTL role queries skip it.
const progressBars = () => queryHostsByRole("progressbar");

describe("BrowseTile — card", () => {
  it("joins the label and count into the accessibility label and shows both", async () => {
    const { view, onPress } = renderTile({ countLabel: "23 supplications" });
    await view;
    await fireEvent.press(screen.getByLabelText("Morning, 23 supplications"));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByText("23 supplications")).toBeTruthy();
  });

  it("uses the bare label without a count and draws no progress", async () => {
    await renderTile().view;
    expect(screen.getByLabelText("Morning")).toBeTruthy();
    expect(progressBars()).toHaveLength(0);
  });

  it("draws partial progress without the done check", async () => {
    await renderTile({ progress: { completed: 1, total: 4 } }).view;
    const [bar] = progressBars();
    expect(bar.props.accessibilityValue).toEqual({ now: 25, min: 0, max: 100 });
    expect(bar.props.accessibilityLabel).toBe("Morning");
  });

  it("draws full progress once every item is done", async () => {
    await renderTile({ progress: { completed: 5, total: 5 } }).view;
    expect(progressBars()[0].props.accessibilityValue.now).toBe(100);
  });

  it("hides the bar for an empty set", async () => {
    await renderTile({ progress: { completed: 0, total: 0 } }).view;
    expect(progressBars()).toHaveLength(0);
  });

  it("ignores preferredFocus off TV", async () => {
    await renderTile({ preferredFocus: true }).view;
    expect(pressableProps(screen.getByLabelText("Morning")).hasTVPreferredFocus).toBeUndefined();
  });
});

describe("BrowseTile — compact", () => {
  it("announces the New badge between label and count", async () => {
    const { view, onPress } = renderTile({
      variant: "compact",
      isNew: true,
      newLabel: "New",
      countLabel: "12",
    });
    await view;
    await fireEvent.press(screen.getByLabelText("Morning, New, 12"));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Morning")).toBeTruthy();
  });

  it("leaves the badge out of the label when the tile is not new", async () => {
    await renderTile({ variant: "compact", newLabel: "New" }).view;
    expect(screen.getByLabelText("Morning")).toBeTruthy();
    expect(screen.queryByLabelText("Morning, New")).toBeNull();
  });

  it("ignores preferredFocus off TV", async () => {
    await renderTile({ variant: "compact", preferredFocus: true }).view;
    expect(pressableProps(screen.getByLabelText("Morning")).hasTVPreferredFocus).toBeUndefined();
  });
});

describe("BrowseTile on TV", () => {
  usePlatform({ OS: "android", isTV: true });

  it.each([["card"], ["compact"]] as const)(
    "takes preferred focus in the %s variant when asked",
    async (variant) => {
      await renderTile({ variant, preferredFocus: true }).view;
      expect(pressableProps(screen.getByLabelText("Morning")).hasTVPreferredFocus).toBe(true);
    },
  );

  it.each([["card"], ["compact"]] as const)(
    "does not take preferred focus in the %s variant otherwise",
    async (variant) => {
      await renderTile({ variant }).view;
      expect(pressableProps(screen.getByLabelText("Morning")).hasTVPreferredFocus).toBeUndefined();
    },
  );

  it("still shows progress on TV", async () => {
    await renderTile({ progress: { completed: 3, total: 3 } }).view;
    expect(progressBars()).toHaveLength(1);
  });
});
