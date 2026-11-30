import type { TasbeehMisbahaAppearance } from "@munib-tracker/shared/types";
import { act, screen } from "@testing-library/react-native";

import MisbahaFace from "@/components/tasbeeh/faces/misbaha-face";
import type { TasbeehFaceProps } from "@/components/tasbeeh/faces/types";
import { Springs } from "@/constants/motion";
import { strandCountEvent } from "@/lib/tasbeeh/bead-layout";
import { resolveTasbeehAppearance, strandModelFor } from "@/lib/tasbeeh/designs";
import { defined } from "@/test-support/assert";
import {
  type MockGestureConfig,
  mockGestures,
  resetGestureMocks,
} from "@/test-support/mocks/gesture-handler";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { parentOf, queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

const mockWithSpring = jest.fn((toValue: unknown, _config?: unknown) => toValue);
jest.mock("react-native-reanimated", () => ({
  ...require("@/test-support/mocks/reanimated").reanimatedWorkletMock,
  withSpring: (toValue: unknown, config?: unknown) => mockWithSpring(toValue, config),
}));
jest.mock(
  "react-native-gesture-handler",
  () => require("@/test-support/mocks/gesture-handler").gestureHandlerMock,
);
jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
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
const BEAD = Math.round(SIZE * 0.085);

type PanConfig = MockGestureConfig & { onFinalize?: () => void };
const pan = () => defined(mockGestures.pan as PanConfig | undefined, "pan gesture");

async function renderFace(
  misbaha: Partial<TasbeehMisbahaAppearance> = {},
  overrides: Partial<TasbeehFaceProps> = {},
) {
  const props: TasbeehFaceProps = {
    count: 33,
    target: 33,
    complete: false,
    size: SIZE,
    tv: false,
    reduceMotion: false,
    appearance: resolveTasbeehAppearance(
      { design: "misbaha", misbaha: misbaha as TasbeehMisbahaAppearance },
      { tv: false },
    ),
    onCount: jest.fn(),
    onUndo: jest.fn(),
    onGestureActive: jest.fn(),
    ...overrides,
  };
  const view = await renderWithTheme(<MisbahaFace {...props} />);
  return { props, view };
}

const tassel = () => screen.getByTestId("misbaha-tassel");
/** The strand box: the tassel hangs in the imam item, which sits on the strand. */
const strandHeight = () => flattenStyle(parentOf(tassel(), 2).props.style).height;

beforeEach(() => {
  mockDark = false;
  mockWithSpring.mockClear();
});

afterEach(() => {
  resetGestureMocks();
  resetMockWindowSize();
});

const lines = () => queryHostsByType("RNSVGLine");
const tasselStyle = () => flattenStyle(tassel().props.style);
/** The strand's item frames (the thread SVG is the first child). */
const items = () => parentOf(tassel(), 2).children.slice(1) as ReturnType<typeof tassel>[];
const stageStyle = () => flattenStyle(parentOf(tassel(), 3).props.style);
const readoutStyle = () => flattenStyle(parentOf(screen.getByText("of 33"), 2).props.style);

describe("MisbahaFace", () => {
  describe("tassel", () => {
    it("hangs a silk fringe in the thread colour from the imam bead on the arc", async () => {
      await renderFace({ tassel: { style: "silk" } });
      expect(lines()).toHaveLength(5);
      expect(lines()[0]?.props.strokeDasharray).toBeUndefined();
      expect(tasselStyle().height).toBeCloseTo(BEAD * 1.35 * 1.6);
      expect(tasselStyle().transform).toEqual([{ rotate: "90deg" }]);
    });

    it("draws a coloured chain, shorter and turned the other way on a loop", async () => {
      await renderFace({ tassel: { style: "chain", color: "#ff0000" }, layout: "loop" });
      expect(lines()).toHaveLength(1);
      const chain = defined(lines()[0], "chain line");
      expect(chain.props.strokeDasharray).toHaveLength(2);
      expect(chain.props.stroke).toEqual({ type: 0, payload: 0xffff0000 });
      expect(tasselStyle().height).toBeCloseTo(BEAD * 1.3);
      expect(tasselStyle().transform).toEqual([{ rotate: "-90deg" }]);
    });
  });

  describe("layout", () => {
    it("lays the strand flat in a short landscape window", async () => {
      setMockWindowSize(900, 400);
      await renderFace();
      expect(strandHeight()).toBe(Math.round(SIZE * 0.82));
    });

    it("keeps the hanging arc in a tall landscape window", async () => {
      setMockWindowSize(900, 700);
      await renderFace();
      expect(strandHeight()).toBe(SIZE);
    });

    it("keeps the arc in a style-sheet preview, whatever the window", async () => {
      setMockWindowSize(900, 400);
      await renderFace({}, { preview: true });
      expect(strandHeight()).toBe(SIZE);
      expect(screen.queryByTestId("gesture-detector")).toBeNull();
      expect(screen.queryByText("of 33")).toBeNull();
    });

    it("places the readout for a loop differently from the arc", async () => {
      const { view } = await renderFace({ layout: "arc" });
      const arc = readoutStyle();
      await view.unmount();
      await renderFace({ layout: "loop" });
      expect(readoutStyle()).not.toEqual(arc);
    });

    it("draws beads near the gap solid and hides the ones past the strand ends", async () => {
      await renderFace();
      const opacities = items().map((item) => flattenStyle(item.props.style).opacity);
      expect(opacities).toContain(1);
      expect(opacities).toContain(0);
    });
  });

  describe("velvet background", () => {
    it("has no gradient on the plain surface", async () => {
      await renderFace({ background: "surface" });
      expect(stageStyle().backgroundImage).toBeUndefined();
    });

    it("glows a little stronger in dark mode", async () => {
      const { view } = await renderFace({ background: "velvet" });
      const light = stageStyle().backgroundImage;
      expect(light).toMatch(/^radial-gradient\(/);
      await view.unmount();
      mockDark = true;
      await renderFace({ background: "velvet" });
      const dark = stageStyle().backgroundImage;
      expect(dark).toMatch(/^radial-gradient\(/);
      expect(dark).not.toBe(light);
    });
  });

  describe("drag", () => {
    const drag = async (distance: number) =>
      act(async () => {
        pan().onActivate?.();
        pan().onUpdate?.({ translationX: 0, translationY: distance });
        pan().onFinalize?.();
      });

    it("counts a spacer when the dragged bead is the one before a fasil", async () => {
      const appearance = resolveTasbeehAppearance({ design: "misbaha" }, { tv: false });
      const model = strandModelFor(appearance.misbaha, 33);
      const beforeSpacer = Array.from({ length: 32 }, (_, i) => i).find(
        (count) => strandCountEvent(model, count + 1) === "spacer",
      );
      const { props } = await renderFace({}, { count: defined(beforeSpacer, "spacer bead") });
      await drag(400);
      expect(props.onCount).toHaveBeenCalledWith("spacer");
    });

    it("counts a plain bead elsewhere", async () => {
      const { props } = await renderFace({}, { count: 3 });
      await drag(400);
      expect(props.onCount).toHaveBeenCalledWith("bead");
    });

    it("springs a short drag back and reports the gesture over", async () => {
      const { props } = await renderFace({}, { count: 3 });
      await drag(6);
      expect(props.onCount).not.toHaveBeenCalled();
      expect(mockWithSpring).toHaveBeenCalledWith(0, Springs.gentle);
      expect(props.onGestureActive).toHaveBeenNthCalledWith(1, true);
      expect(props.onGestureActive).toHaveBeenLastCalledWith(false);
    });

    it("snaps a short drag back without a spring under reduced motion", async () => {
      const { props } = await renderFace({}, { count: 3, reduceMotion: true });
      await drag(6);
      expect(mockWithSpring).not.toHaveBeenCalled();
      expect(props.onGestureActive).toHaveBeenLastCalledWith(false);
    });
  });
});
