import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { QuickActionGrid, type QuickActionItem } from "@/components/ui/quick-action";
import { SortableGrid } from "@/components/ui/sortable";
import { Radius, withAlpha } from "@/constants/theme";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { lastProps } from "@/test-support/mock-calls";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);

// The drag grid is covered by sortable.test.tsx — here it is a probe that hands
// QuickActionGrid's own `itemLabel` / `renderItem` the states a drag produces.
jest.mock("@/components/ui/sortable", () => ({
  SortableGrid: jest.fn(() => null),
}));

const mockDark = { value: false };
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const value = actual.useThemeTokens();
      return mockDark.value ? { ...value, tokens: { ...value.tokens, isDark: true } } : value;
    },
  };
});

type GridProps = Parameters<typeof SortableGrid>[0];
const gridProps = () => lastProps(jest.mocked(SortableGrid)) as unknown as GridProps;

const TINT = "#336699";
const makeItems = (count: number): QuickActionItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    label: `Item ${index}`,
    icon: "star",
    tint: TINT,
    onPress: jest.fn(),
  }));

const info = (overrides: { index?: number; active?: boolean } = {}) => ({
  index: overrides.index ?? 0,
  count: 3,
  active: overrides.active ?? false,
  handle: null,
  accessibility: { accessibilityActions: [], onAccessibilityAction: jest.fn() },
  focusProps: { onFocus: jest.fn(), onBlur: jest.fn() },
});

/** The tinted icon well (sized `wellSize` × `wellSize`) inside a tile. */
const wells = (size: number) =>
  screen.container.queryAll(
    (node) =>
      typeof node.type === "string" &&
      flattenStyle(node.props.style).width === size &&
      flattenStyle(node.props.style).height === size,
  );

async function renderEditing(onRemove?: (id: string) => void) {
  await renderWithTheme(
    <QuickActionGrid items={makeItems(3)} editing onReorder={jest.fn()} onRemove={onRemove} />,
  );
}

async function renderSlot(node: ReactNode) {
  return renderWithTheme(node);
}

beforeEach(() => {
  jest.mocked(SortableGrid).mockClear();
  mockDark.value = false;
});

afterEach(() => resetMockWindowSize());

describe("QuickActionGrid edit mode — drag states", () => {
  it("labels unknown ids by the id itself", async () => {
    await renderEditing();
    expect(gridProps().itemLabel("item-1")).toBe("Item 1");
    expect(gridProps().itemLabel("gone")).toBe("gone");
  });

  it("renders nothing for an id that is no longer in the items", async () => {
    await renderEditing();
    expect(gridProps().renderItem("gone", info())).toBeNull();
  });

  it("lifts the dragged tile onto a card background", async () => {
    await renderEditing();
    const { result } = await renderHookWithTheme(() => useThemeTokens());
    const card = result.current.colors.card;
    await renderSlot(gridProps().renderItem("item-2", info({ index: 2, active: true })));

    expect(flattenStyle(screen.getByLabelText("Item 2").props.style).backgroundColor).toBe(card);
  });

  it("leaves a resting tile without the lifted background", async () => {
    await renderEditing();
    const { result } = await renderHookWithTheme(() => useThemeTokens());
    const card = result.current.colors.card;
    await renderSlot(gridProps().renderItem("item-0", info()));
    expect(flattenStyle(screen.getByLabelText("Item 0").props.style).backgroundColor).not.toBe(
      card,
    );
  });

  it("offers no hide button without onRemove", async () => {
    await renderEditing();
    await renderSlot(gridProps().renderItem("item-1", info({ index: 1 })));
    expect(screen.getByLabelText("Item 1")).toBeTruthy();
    expect(screen.queryByLabelText("Hide Item 1")).toBeNull();
  });

  it("offers a hide button that reports the id when onRemove is set", async () => {
    const onRemove = jest.fn();
    await renderEditing(onRemove);
    await renderSlot(gridProps().renderItem("item-1", info({ index: 1 })));
    await fireEvent.press(screen.getByLabelText("Hide Item 1"));
    expect(onRemove).toHaveBeenCalledWith("item-1");
  });

  it("re-measures the label width from the editing grid's layout", async () => {
    await renderEditing();
    const before = gridProps().renderItem;
    await act(async () => {
      await fireEvent(screen.getByTestId("quick-action-grid-editing"), "layout", {
        nativeEvent: { layout: { width: 90, height: 100 } },
      });
    });
    // New layout → a new render pass with the measured width.
    expect(gridProps().renderItem).not.toBe(before);
    await renderSlot(gridProps().renderItem("item-1", info({ index: 1 })));
    // 90 / 3 columns − tile inset leaves too little room for "Item" → shrunk.
    expect(flattenStyle(screen.getByText("Item 1").props.style).fontSize).toBeLessThan(12);
  });
});

describe("QuickActionGrid well styling", () => {
  it("tints the well lightly in light mode", async () => {
    await renderWithTheme(<QuickActionGrid items={makeItems(2)} />);
    const [well] = wells(52);
    expect(flattenStyle(well.props.style)).toEqual(
      expect.objectContaining({
        backgroundColor: withAlpha(TINT, 0.12),
        borderColor: withAlpha(TINT, 0.22),
        borderRadius: Radius.lg,
      }),
    );
  });

  it("tints the well more strongly in dark mode", async () => {
    mockDark.value = true;
    await renderWithTheme(<QuickActionGrid items={makeItems(2)} />);
    const [well] = wells(52);
    expect(flattenStyle(well.props.style)).toEqual(
      expect.objectContaining({
        backgroundColor: withAlpha(TINT, 0.2),
        borderColor: withAlpha(TINT, 0.34),
      }),
    );
  });

  it("uses the smaller radius for compact single-row wells", async () => {
    setMockWindowSize(410);
    await renderWithTheme(<QuickActionGrid items={makeItems(5)} singleRow />);
    // 410pt − card (32) + screen (48) padding = 330pt → 5 slots of 66pt → 47pt wells.
    const found = wells(47);
    expect(found).toHaveLength(5);
    expect(flattenStyle(found[0].props.style).borderRadius).toBe(Radius.md);
  });
});
