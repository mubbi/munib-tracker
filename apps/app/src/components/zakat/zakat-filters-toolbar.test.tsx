import { fireEvent, screen } from "@testing-library/react-native";
import * as Reanimated from "react-native-reanimated";

import { ZakatFiltersToolbar } from "@/components/zakat/zakat-filters-toolbar";
import { buildZakatCalculatorState, buildZakatResult } from "@/test-support/fixtures/zakat";
import { setMockLiquidGlass } from "@/test-support/mocks/glass-surface";
import { queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/components/ui/glass-surface", () =>
  require("@/test-support/mocks/glass-surface").glassSurfaceWithComponentMock(),
);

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

type Props = Parameters<typeof ZakatFiltersToolbar>[0];

async function renderToolbar(overrides: Partial<Props> = {}) {
  const state = buildZakatCalculatorState({
    result: buildZakatResult({ totalDue: 25 }),
  });
  const props: Props = {
    ...state,
    visible: true,
    onOpenCurrency: jest.fn(),
    onOpenNumberFormat: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<ZakatFiltersToolbar {...props} />);
  return props;
}

describe("ZakatFiltersToolbar", () => {
  afterEach(() => setMockLiquidGlass(false));

  it.each(["Gold/g $80", "Silver/g $1", "Nisab $600", "Due $25"])(
    "shows the %s chip",
    async (label) => {
      await renderToolbar();
      expect(screen.getByLabelText(label)).toBeTruthy();
    },
  );

  it("shows the selected currency and number format", async () => {
    await renderToolbar();
    expect(screen.getByText("USD")).toBeTruthy();
    expect(screen.getByText("1,000.00")).toBeTruthy();
  });

  it("opens the currency picker", async () => {
    const props = await renderToolbar();
    await fireEvent.press(screen.getByLabelText("Change zakat currency"));
    expect(props.onOpenCurrency).toHaveBeenCalled();
  });

  it("opens the number format picker", async () => {
    const props = await renderToolbar();
    await fireEvent.press(screen.getByLabelText("Change number format"));
    expect(props.onOpenNumberFormat).toHaveBeenCalled();
  });

  it("refreshes live prices", async () => {
    const props = await renderToolbar();
    await fireEvent.press(screen.getByLabelText("Refresh live market prices"));
    expect(props.applyLivePrices).toHaveBeenCalled();
  });

  it("offers to restore live prices after manual edits", async () => {
    await renderToolbar({ pricesManual: true });
    expect(screen.getByLabelText("Reset to live gold and silver prices")).toBeTruthy();
    expect(screen.getByText("Use live prices again")).toBeTruthy();
  });

  it("hides market, nisab and due chips when there is no data", async () => {
    await renderToolbar({
      market: { data: undefined, isLoading: true, isFetching: false, isError: false },
      effectiveNisab: 0,
      hasInput: false,
      currency: { code: "AED", symbol: "د.إ", name: "UAE Dirham", glyph: "AED" },
      numberFormat: "space_comma",
      visible: false,
    } as Partial<Props>);
    expect(screen.queryByLabelText(/^Gold\/g/)).toBeNull();
    expect(screen.queryByLabelText(/^Nisab/)).toBeNull();
    expect(screen.queryByLabelText(/^Due/)).toBeNull();
    expect(screen.getByText("1 000,00")).toBeTruthy();
  });

  it("shows a zero due chip when nothing is due", async () => {
    setMockLiquidGlass(true);
    await renderToolbar({ result: buildZakatResult() });
    expect(screen.getByLabelText("Due $0")).toBeTruthy();
  });

  it("falls back to the default format label for an unknown format", async () => {
    await renderToolbar({ numberFormat: "bogus" as Props["numberFormat"] });
    expect(screen.getByText("1,000.00")).toBeTruthy();
  });

  it("shows zero for a metal price the market did not return", async () => {
    const { market } = buildZakatCalculatorState();
    await renderToolbar({
      market: {
        ...market,
        data: { ...market.data, goldPerGram: undefined, silverPerGram: undefined },
      } as unknown as Props["market"],
    });
    expect(screen.getByLabelText("Gold/g $0")).toBeTruthy();
    expect(screen.getByLabelText("Silver/g $0")).toBeTruthy();
  });

  it("hides itself (display: none) once fully faded out and shows when revealed", async () => {
    // Record every animated-style worklet; the bar's own is the one that sets `display`.
    const worklets: (() => Record<string, unknown>)[] = [];
    jest.spyOn(Reanimated, "useAnimatedStyle").mockImplementation((worklet) => {
      worklets.push(worklet as () => Record<string, unknown>);
      return {};
    });
    const barStyle = () =>
      worklets
        .map((worklet) => worklet())
        .filter((style) => "display" in style)
        .at(-1);
    try {
      await renderToolbar({ visible: false });
      expect(barStyle()).toMatchObject({ opacity: 0, display: "none" });
      await screen.unmount();
      worklets.length = 0;
      await renderToolbar({ visible: true });
      expect(barStyle()).toMatchObject({ opacity: 1, display: "flex" });
    } finally {
      jest.restoreAllMocks();
    }
  });

  describe("backdrop scrim", () => {
    afterEach(() => {
      mockTheme.dark = false;
    });

    /** The tinted, non-interactive absolute-fill scrim behind the chips. */
    function scrimColor(): unknown {
      const scrim = queryHostsByType("View")
        .map((node) => flattenStyle(node.props.style))
        .find(
          (style) =>
            style.position === "absolute" &&
            style.pointerEvents === "none" &&
            typeof style.backgroundColor === "string",
        );
      return scrim?.backgroundColor;
    }

    it.each([false, true])("is lighter in dark mode (liquid glass=%s)", async (glass) => {
      setMockLiquidGlass(glass);
      await renderToolbar();
      const light = scrimColor();
      await screen.unmount();
      mockTheme.dark = true;
      await renderToolbar();
      const dark = scrimColor();
      expect(light).toBeDefined();
      expect(dark).toBeDefined();
      expect(dark).not.toBe(light);
    });
  });
});
