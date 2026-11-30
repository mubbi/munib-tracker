import { fireEvent, screen } from "@testing-library/react-native";
import { StyleSheet, Text, View } from "react-native";

import {
  LEARN_SPLIT_MAX_WIDTH,
  LearnGrid,
  LearnSplitLayout,
  LearnTopicGrid,
  type LearnTopicGridItem,
  useLearnColumns,
  useLearnWideLayout,
} from "@/components/learn-guide/learn-wide-layout";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { usePlatform } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";

jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);

const icon = { ios: "star", android: "star", web: "star" } as const;

function topic(overrides: Partial<LearnTopicGridItem> = {}): LearnTopicGridItem {
  return {
    id: "t1",
    icon,
    title: "Wudu",
    subtitle: "Steps",
    badge: "New",
    onPress: jest.fn(),
    ...overrides,
  };
}

describe("useLearnWideLayout", () => {
  afterEach(resetMockWindowSize);

  it.each([
    [390, false, false, undefined],
    [900, true, false, undefined],
    [1300, true, true, LEARN_SPLIT_MAX_WIDTH],
  ])("at %ipx reports wide=%s split=%s", async (width, wide, split, maxContentWidth) => {
    setMockWindowSize(width);
    const { result } = await renderHookWithTheme(() => useLearnWideLayout());
    expect(result.current).toEqual(expect.objectContaining({ wide, split, maxContentWidth }));
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("never goes wide and uses one column", async () => {
      setMockWindowSize(1920);
      const { result } = await renderHookWithTheme(() => ({
        layout: useLearnWideLayout(),
        cols: useLearnColumns(),
      }));
      expect(result.current.layout.split).toBe(false);
      expect(result.current.cols).toBe(1);
    });
  });
});

describe("LearnGrid", () => {
  afterEach(resetMockWindowSize);

  it.each([
    [390, true],
    [390, false],
    [1300, true],
  ])("renders every child at %ipx (passthrough=%s)", async (width, passthrough) => {
    setMockWindowSize(width);
    await renderWithTheme(
      <LearnGrid passthrough={passthrough} style={{ gap: 4 }}>
        <Text>a</Text>
        <Text>b</Text>
      </LearnGrid>,
    );
    expect(screen.getByText("a")).toBeTruthy();
    expect(screen.getByText("b")).toBeTruthy();
  });
});

describe("LearnSplitLayout", () => {
  afterEach(resetMockWindowSize);

  it("renders the fallback below the breakpoint", async () => {
    await renderWithTheme(
      <LearnSplitLayout aside={<Text>aside</Text>} fallback={<Text>fallback</Text>}>
        <Text>main</Text>
      </LearnSplitLayout>,
    );
    expect(screen.getByText("fallback")).toBeTruthy();
    expect(screen.queryByText("aside")).toBeNull();
  });

  it("renders children without a fallback below the breakpoint", async () => {
    await renderWithTheme(
      <LearnSplitLayout aside={<Text>aside</Text>}>
        <Text>main</Text>
      </LearnSplitLayout>,
    );
    expect(screen.getByText("main")).toBeTruthy();
  });

  it("lays out main and aside side by side when split", async () => {
    setMockWindowSize(1300, 900);
    await renderWithTheme(
      <LearnSplitLayout aside={<View testID="aside" />} asideWidth={280}>
        <Text>main</Text>
      </LearnSplitLayout>,
    );
    const asideWrap = screen.getByTestId("aside").parent;
    if (!asideWrap) throw new Error("aside wrapper missing");
    await fireEvent(asideWrap, "layout", { nativeEvent: { layout: { height: 300 } } });
    expect(screen.getByText("main")).toBeTruthy();
    expect(JSON.stringify(asideWrap.props.style)).toContain("280");
  });
});

describe("LearnTopicGrid", () => {
  afterEach(resetMockWindowSize);

  it("renders stacked nav rows on phones", async () => {
    const item = topic();
    await renderWithTheme(<LearnTopicGrid items={[item]} />);
    await fireEvent.press(screen.getByLabelText("Wudu. Steps. New"));
    expect(item.onPress).toHaveBeenCalled();
  });

  it("renders equal-height tiles on wide screens", async () => {
    setMockWindowSize(1300);
    const full = topic();
    const bare = topic({
      id: "t2",
      title: "Ghusl",
      subtitle: undefined,
      badge: undefined,
      tint: "#f00",
    });
    await renderWithTheme(<LearnTopicGrid items={[full, bare]} />);
    await fireEvent.press(screen.getByLabelText("Ghusl"));
    expect(bare.onPress).toHaveBeenCalled();
    expect(screen.getByText("New")).toBeTruthy();
  });
});

describe("LearnGrid defaults", () => {
  afterEach(resetMockWindowSize);

  it("wraps children in a grid by default even on phones", async () => {
    await renderWithTheme(
      <LearnGrid>
        <Text>only</Text>
      </LearnGrid>,
    );
    expect(screen.getByText("only")).toBeTruthy();
  });
});

describe("LearnSplitLayout on web", () => {
  usePlatform({ OS: "web" });
  afterEach(resetMockWindowSize);

  async function renderSplit(asideHeight: number) {
    setMockWindowSize(1300, 900);
    await renderWithTheme(
      <LearnSplitLayout aside={<View testID="aside" />}>
        <Text>main</Text>
      </LearnSplitLayout>,
    );
    const asideWrap = screen.getByTestId("aside").parent;
    if (!asideWrap) throw new Error("aside wrapper missing");
    await fireEvent(asideWrap, "layout", { nativeEvent: { layout: { height: asideHeight } } });
    return asideWrap;
  }

  it("marks the aside as a complementary landmark and pins it while it fits", async () => {
    const asideWrap = await renderSplit(300);
    expect(asideWrap.props.role).toBe("complementary");
    expect(StyleSheet.flatten(asideWrap.props.style)).toMatchObject({ position: "sticky" });
  });

  it("does not pin an aside taller than the viewport", async () => {
    const asideWrap = await renderSplit(5000);
    expect(StyleSheet.flatten(asideWrap.props.style).position).not.toBe("sticky");
  });
});

describe("LearnTopicGrid disabled rows and TV columns", () => {
  afterEach(resetMockWindowSize);

  it("keeps a coming-soon topic unpressable in the wide grid", async () => {
    setMockWindowSize(1300);
    const soon = topic({ id: "soon", title: "Tafsir", disabled: true });
    const bare = topic({
      id: "bare",
      title: "Seerah",
      subtitle: undefined,
      badge: undefined,
      disabled: true,
    });
    await renderWithTheme(<LearnTopicGrid items={[soon, bare]} />);
    const row = screen.getByTestId("learn-disabled-soon");
    expect(row.props.accessibilityLabel).toBe("Tafsir. Steps. New");
    expect(row.props.accessibilityState).toEqual({ disabled: true });
    expect(screen.getByText("Steps")).toBeTruthy();
    expect(screen.getByText("New")).toBeTruthy();
    expect(screen.getByTestId("learn-disabled-bare").props.accessibilityLabel).toBe("Seerah");
    await fireEvent.press(row);
    expect(soon.onPress).not.toHaveBeenCalled();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("wraps rows into the requested columns on the landscape canvas", async () => {
      const a = topic({ id: "a", title: "Wudu" });
      const b = topic({ id: "b", title: "Ghusl", subtitle: undefined, badge: undefined });
      const soon = topic({ id: "soon", title: "Tafsir", disabled: true });
      await renderWithTheme(<LearnTopicGrid items={[a, b, soon]} tvColumns={2} />);
      expect(screen.getByTestId("learn-disabled-soon").props.accessibilityState).toEqual({
        disabled: true,
      });
      await fireEvent.press(screen.getByLabelText("Ghusl"));
      expect(b.onPress).toHaveBeenCalled();
      expect(screen.getByLabelText("Wudu. Steps. New")).toBeTruthy();
    });

    it("stacks rows in one column by default", async () => {
      const a = topic();
      await renderWithTheme(<LearnTopicGrid items={[a]} />);
      await fireEvent.press(screen.getByLabelText("Wudu. Steps. New"));
      expect(a.onPress).toHaveBeenCalled();
    });
  });
});
