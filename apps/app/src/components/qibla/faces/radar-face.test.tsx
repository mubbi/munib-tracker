import { processColor } from "react-native";
import { cancelAnimation, withRepeat } from "react-native-reanimated";

import { withAlpha } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import RadarFace from "./radar-face";
import { useStaticQiblaMotion } from "./shared";
import type { QiblaFaceProps } from "./types";

jest.mock("react-native-reanimated", () => ({
  ...require("@/test-support/mocks/reanimated").reanimatedWorkletMock,
  withRepeat: jest.fn((animation: unknown) => animation),
  cancelAnimation: jest.fn(),
}));

let mockDark = false;
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const result = actual.useThemeTokens();
      return mockDark ? { ...result, tokens: { ...result.tokens, isDark: true } } : result;
    },
  };
});

type HarnessProps = Partial<Omit<QiblaFaceProps, "motion">>;

let accent = "";

function Harness(props: HarnessProps) {
  const bearing = props.bearing ?? 292;
  const motion = useStaticQiblaMotion(bearing);
  accent = useThemeTokens().colors.accent;
  return (
    <RadarFace
      size={200}
      bearing={bearing}
      hasCompass={false}
      aligned={false}
      offsetDeg={0}
      reduceMotion={false}
      {...props}
      motion={motion}
    />
  );
}

/** Flattened styles of every host View that carries an animated `opacity` (the ping ring). */
const pingStyle = () => {
  const ping = queryHostsByType("View")
    .map((node) => flattenStyle(node.props.style))
    .find((style) => "opacity" in style && Array.isArray(style.transform));
  if (!ping) throw new Error("ping ring not rendered");
  return ping;
};

/** Every rotation applied to a layer (dial layers and the sweeping beam). */
const rotations = () =>
  queryHostsByType("View").map(
    (node) =>
      (flattenStyle(node.props.style).transform as { rotate?: string }[] | undefined)?.[0]?.rotate,
  );

/** SVG circle fills as processed colour ints (react-native-svg converts them). */
const dialFills = () =>
  queryHostsByType("RNSVGCircle").map(
    (node) => (node.props.fill as { payload?: number } | null)?.payload,
  );
const svgColor = (color: string) => processColor(color);

beforeEach(() => {
  mockDark = false;
  jest.mocked(withRepeat).mockClear();
  jest.mocked(cancelAnimation).mockClear();
});

describe("RadarFace", () => {
  it("sweeps the beam and pings the Kaaba contact when motion is allowed", async () => {
    await renderWithTheme(<Harness />);
    expect(jest.mocked(withRepeat).mock.calls.map(([animation]) => animation)).toEqual(
      expect.arrayContaining([360, 1]),
    );
    expect(pingStyle().opacity).toBeCloseTo(0.7);
  });

  it("stops both loops on unmount", async () => {
    const { unmount } = await renderWithTheme(<Harness />);
    jest.mocked(cancelAnimation).mockClear();
    await unmount();
    expect(cancelAnimation).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["reduced motion", { reduceMotion: true }],
    ["a thumbnail preview", { preview: true }],
  ])("holds the beam still for %s", async (_label, props) => {
    await renderWithTheme(<Harness {...props} />);
    expect(withRepeat).not.toHaveBeenCalled();
    expect(cancelAnimation).toHaveBeenCalled();
    expect(rotations()).toContain("315deg");
    expect(pingStyle().opacity).toBe(0);
  });

  it("draws the top pointer only with a live compass", async () => {
    const { rerender } = await renderWithTheme(<Harness />);
    const without = queryHostsByType("RNSVGPath").length;
    await rerender(<Harness hasCompass />);
    expect(queryHostsByType("RNSVGPath").length).toBeGreaterThan(without);
  });

  it("tints the dial more strongly in dark mode", async () => {
    const { rerender } = await renderWithTheme(<Harness />);
    expect(dialFills()).toContain(svgColor(withAlpha(accent, 0.07)));
    expect(dialFills()).not.toContain(svgColor(withAlpha(accent, 0.13)));

    mockDark = true;
    await rerender(<Harness reduceMotion />);
    expect(dialFills()).toContain(svgColor(withAlpha(accent, 0.13)));
  });
});
