import { screen } from "@testing-library/react-native";

import PebblesFace from "@/components/tasbeeh/faces/pebbles-face";
import type { TasbeehFaceProps } from "@/components/tasbeeh/faces/types";
import { resolveTasbeehAppearance } from "@/lib/tasbeeh/designs";
import { queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

// Runs the moving pebble's animated-style worklet on every render.
jest.mock(
  "react-native-reanimated",
  () => require("@/test-support/mocks/reanimated").reanimatedWorkletMock,
);
jest.mock(
  "react-native-gesture-handler",
  () => require("@/test-support/mocks/gesture-handler").gestureHandlerMock,
);

let mockDark = false;
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const real = actual.useThemeTokens();
      return mockDark ? { ...real, tokens: { ...real.tokens, isDark: true } } : real;
    },
  };
});

const SIZE = 300;

function faceProps(overrides: Partial<TasbeehFaceProps> = {}): TasbeehFaceProps {
  return {
    count: 5,
    target: 33,
    complete: false,
    size: SIZE,
    tv: false,
    reduceMotion: false,
    appearance: resolveTasbeehAppearance(
      { design: "pebbles", pebbles: { item: "stones" } },
      { tv: false },
    ),
    onCount: jest.fn(),
    onUndo: jest.fn(),
    ...overrides,
  };
}

/** Pebbles are the views drawn beside the dishes' SVG. */
function pebbleCentres(): number[] {
  const plane = screen.getByTestId("tasbeeh-face-pebbles").children[0];
  if (typeof plane === "string" || !plane) throw new Error("no pebble plane");
  return plane.children.slice(1).map((node) => {
    if (typeof node === "string") throw new Error("unexpected text");
    const style = flattenStyle(node.props.style) as {
      width: number;
      transform: [{ translateX: number }];
    };
    return style.transform[0].translateX + style.width / 2;
  });
}

/** The counted dish sits at the reading end (right in LTR). */
const inCountedDish = () => pebbleCentres().filter((x) => x > SIZE / 2).length;

/** Rim stroke of the dishes (the first dish's outline ellipse). */
const rimStroke = () => queryHostsByType("RNSVGEllipse")[0]?.props.stroke;

beforeEach(() => {
  mockDark = false;
});

describe("PebblesFace", () => {
  it("rests every counted pebble, the last moved one too, in the counted dish", async () => {
    await renderWithTheme(<PebblesFace {...faceProps({ count: 5 })} />);
    expect(pebbleCentres()).toHaveLength(33);
    expect(inCountedDish()).toBe(5);
  });

  it("draws a stronger dish rim in dark mode", async () => {
    const view = await renderWithTheme(<PebblesFace {...faceProps()} />);
    const light = rimStroke();
    expect(light).toBeDefined();
    await view.unmount();
    mockDark = true;
    await renderWithTheme(<PebblesFace {...faceProps()} />);
    expect(rimStroke()).toBeDefined();
    expect(rimStroke()).not.toEqual(light);
  });
});
