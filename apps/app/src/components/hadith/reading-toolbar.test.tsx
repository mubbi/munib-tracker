import { fireEvent, screen } from "@testing-library/react-native";
import { useRef } from "react";
import * as Reanimated from "react-native-reanimated";

import { HadithReadingToolbar } from "@/components/hadith/reading-toolbar";
import { setMockLiquidGlass } from "@/test-support/mocks/glass-surface";
import { mockSharedValue } from "@/test-support/mocks/reanimated";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

const mockTheme = { dark: false };
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const result = actual.useThemeTokens();
      return mockTheme.dark ? { ...result, tokens: { ...result.tokens, isDark: true } } : result;
    },
  };
});

const mockFullscreen = { supported: false, active: false, toggle: jest.fn(async () => undefined) };

jest.mock("@/hooks/use-reading-fullscreen", () => ({
  useReadingFullscreen: () => mockFullscreen,
}));
jest.mock("@/components/reading-font-controls", () => ({ ReadingFontControls: () => null }));
jest.mock("@/components/ui/glass-surface", () =>
  require("@/test-support/mocks/glass-surface").glassSurfaceWithComponentMock(),
);

type Props = Parameters<typeof HadithReadingToolbar>[0];

async function renderToolbar(overrides: Partial<Props> = {}) {
  const props: Props = {
    visible: true,
    progress: { value: 0.2 } as Props["progress"],
    showArabic: true,
    showTranslation: false,
    showNarrator: true,
    showGrade: false,
    showIsnad: true,
    showSharh: false,
    onBackToTop: jest.fn(),
    onToggleArabic: jest.fn(),
    onToggleTranslation: jest.fn(),
    onToggleNarrator: jest.fn(),
    onToggleGrade: jest.fn(),
    onToggleIsnad: jest.fn(),
    onToggleSharh: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<HadithReadingToolbar {...props} />);
  return props;
}

describe("HadithReadingToolbar", () => {
  beforeEach(() => {
    Object.assign(mockFullscreen, { supported: false, active: false });
    mockFullscreen.toggle.mockClear();
  });
  afterEach(() => setMockLiquidGlass(false));

  it.each([
    ["Show Arabic", "onToggleArabic", true],
    ["Show translation", "onToggleTranslation", false],
    ["Show narrator", "onToggleNarrator", true],
    ["Show grade", "onToggleGrade", false],
    ["Show isnad", "onToggleIsnad", true],
    ["Show explanation", "onToggleSharh", false],
  ] as const)("toggles %s", async (label, handler, checked) => {
    const props = await renderToolbar();
    const chip = screen.getByLabelText(label);
    expect(chip.props.accessibilityState).toMatchObject({ checked });
    await fireEvent.press(chip);
    expect(props[handler]).toHaveBeenCalled();
  });

  it("scrolls back to top", async () => {
    const props = await renderToolbar();
    await fireEvent.press(screen.getByLabelText("Back to top"));
    expect(props.onBackToTop).toHaveBeenCalled();
  });

  it("hides chips the collection does not provide", async () => {
    setMockLiquidGlass(true);
    await renderToolbar({
      hasNarrator: false,
      hasGrade: false,
      hasIsnad: false,
      hasSharh: false,
      showBackToTop: false,
    });
    expect(screen.queryByLabelText("Show narrator")).toBeNull();
    expect(screen.queryByLabelText("Show explanation")).toBeNull();
    expect(screen.queryByLabelText("Back to top")).toBeNull();
  });

  it.each([
    [false, "Enter fullscreen"],
    [true, "Exit fullscreen"],
  ])("toggles fullscreen (active=%s)", async (active, label) => {
    Object.assign(mockFullscreen, { supported: true, active });
    await renderToolbar();
    await fireEvent.press(screen.getByLabelText(label));
    expect(mockFullscreen.toggle).toHaveBeenCalled();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("drops back-to-top but keeps the chips", async () => {
      const props = await renderToolbar();
      expect(screen.queryByLabelText("Back to top")).toBeNull();
      await fireEvent.press(screen.getByLabelText("Show Arabic"));
      expect(props.onToggleArabic).toHaveBeenCalled();
    });
  });
});

/** The bar's tinted backdrop: the one absolute-fill layer carrying a translucent card colour. */
function backdropColor(): string {
  const layers = screen.container
    .queryAll((node) => typeof node.type === "string")
    .map((node) => flattenStyle(node.props.style))
    .filter(
      (style) =>
        style.position === "absolute" &&
        style.pointerEvents === "none" &&
        typeof style.backgroundColor === "string" &&
        /^#[0-9a-f]{8}$/i.test(style.backgroundColor),
    );
  expect(layers).toHaveLength(1);
  return layers[0]?.backgroundColor as string;
}

/** The toolbar root (the only host with a bottom hairline). */
function barStyle() {
  const bars = screen.container
    .queryAll((node) => typeof node.type === "string")
    .map((node) => flattenStyle(node.props.style))
    .filter((style) => style.borderBottomColor != null && style.pointerEvents != null);
  expect(bars).toHaveLength(1);
  return bars[0] ?? {};
}

/**
 * Records every `useAnimatedStyle` worklet with stable shared values; `reveal()`
 * evaluates the toolbar's own one (the only style that toggles `display`).
 */
function captureReveal() {
  const worklets: (() => Record<string, unknown>)[] = [];
  jest
    .spyOn(Reanimated, "useSharedValue")
    .mockImplementation((initial) => useRef(mockSharedValue(initial)).current as never);
  jest.spyOn(Reanimated, "useAnimatedStyle").mockImplementation((worklet) => {
    worklets.push(worklet as () => Record<string, unknown>);
    return {};
  });
  return () => {
    const styles = worklets.map((w) => w()).filter((style) => "display" in style);
    return styles.at(-1) ?? {};
  };
}

describe("HadithReadingToolbar — backdrop and reveal", () => {
  beforeEach(() => {
    Object.assign(mockFullscreen, { supported: false, active: false });
  });
  afterEach(() => {
    mockTheme.dark = false;
    setMockLiquidGlass(false);
    jest.restoreAllMocks();
  });

  it.each([
    [false, false, "9e"],
    [false, true, "80"],
    [true, false, "66"],
    [true, true, "47"],
  ])("liquid glass=%s, dark=%s: backdrop alpha #%s", async (glass, dark, alpha) => {
    setMockLiquidGlass(glass);
    mockTheme.dark = dark;
    await renderToolbar();
    expect(backdropColor().slice(-2).toLowerCase()).toBe(alpha);
  });

  it("hidden: the bar ignores touches and animates out of layout", async () => {
    const reveal = captureReveal();
    await renderToolbar({ visible: false });
    expect(barStyle().pointerEvents).toBe("none");
    expect(reveal()).toMatchObject({ opacity: 0, display: "none" });
  });

  it("stays shown while fullscreen even when scrolled away", async () => {
    const reveal = captureReveal();
    Object.assign(mockFullscreen, { supported: true, active: true });
    await renderToolbar({ visible: false });
    expect(barStyle().pointerEvents).toBe("auto");
    expect(reveal()).toMatchObject({ opacity: 1, display: "flex" });
  });
});
