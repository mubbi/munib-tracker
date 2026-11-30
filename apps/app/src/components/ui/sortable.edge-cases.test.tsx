import { act, fireEvent, screen } from "@testing-library/react-native";
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { SortableGrid, SortableList } from "@/components/ui/sortable";
import { triggerHaptic } from "@/lib/haptics";
import { useIsRTL } from "@/lib/rtl";
import { defined } from "@/test-support/assert";
import { mockSharedValue } from "@/test-support/mocks/reanimated";
import { usePlatform } from "@/test-support/platform";
import { parentOf } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

type PanConfig = {
  enabled?: boolean;
  onActivate?: () => void;
  onUpdate?: (event: { translationX: number; translationY: number }) => void;
  onFinalize?: () => void;
};

/** Every `usePanGesture` config, in call order (one per item per render). */
const panConfigs: PanConfig[] = [];
jest.mock("react-native-gesture-handler", () => ({
  __esModule: true,
  GestureDetector: ({ children }: { children: unknown }) => children,
  usePanGesture: (config: PanConfig) => {
    panConfigs.push(config);
    return { kind: "pan" };
  },
}));
jest.mock("@/lib/haptics", () => ({ triggerHaptic: jest.fn() }));
jest.mock("@/lib/rtl", () => ({
  ...jest.requireActual("@/lib/rtl"),
  useIsRTL: jest.fn(() => false),
}));
let keyHandler: { handler: (event: { key: string }) => unknown; enabled: boolean } | null = null;
jest.mock("@/hooks/use-web-key-handler", () => ({
  useWebKeyHandler: (handler: (event: { key: string }) => unknown, enabled: boolean) => {
    keyHandler = { handler, enabled };
  },
}));

type Style = { zIndex?: number; transform?: Record<string, unknown>[] };
/** Every `useAnimatedStyle` worklet, in registration order (one per item per render). */
let worklets: (() => Style)[] = [];
let reducedMotion = false;

beforeEach(() => {
  panConfigs.length = 0;
  worklets = [];
  reducedMotion = false;
  keyHandler = null;
  jest.mocked(triggerHaptic).mockClear();
  jest.mocked(useIsRTL).mockReturnValue(false);
  // Stable shared values (the global stub recreates them every render) and
  // recorded style worklets, so drag state survives re-renders and can be read.
  jest
    .spyOn(Reanimated, "useSharedValue")
    .mockImplementation((initial) => useRef(mockSharedValue(initial)).current as never);
  jest.spyOn(Reanimated, "useAnimatedStyle").mockImplementation((worklet) => {
    worklets.push(worklet as () => Style);
    return {};
  });
  jest.spyOn(Reanimated, "useReducedMotion").mockImplementation(() => reducedMotion);
});
afterEach(() => jest.restoreAllMocks());

const latestPans = (count: number) => panConfigs.slice(-count);
/** The latest style worklet of each of the `count` items, evaluated now. */
const latestStyles = (count: number) => worklets.slice(-count).map((worklet) => worklet());
const labelFor = (id: string) => id.toUpperCase();
const transformOf = (style: Style) => Object.assign({}, ...(style.transform ?? []));

/** Fires `onLayout` on the item wrapper around a rendered tile / row. */
async function layoutItem(testID: string, height: number) {
  await fireEvent(parentOf(screen.getByTestId(testID)), "layout", {
    nativeEvent: { layout: { width: 100, height, x: 0, y: 0 } },
  });
}

async function layoutContainer(width: number) {
  await fireEvent(screen.getByTestId("sortable"), "layout", {
    nativeEvent: { layout: { width, height: 200, x: 0, y: 0 } },
  });
}

const tile = (
  id: string,
  info: Parameters<Parameters<typeof SortableGrid>[0]["renderItem"]>[1],
) => (
  <View testID={`tile-${id}`} accessible {...info.accessibility} {...info.focusProps}>
    <Text>{id}</Text>
  </View>
);

function renderGrid(props: { ids?: string[]; onReorder?: jest.Mock } = {}) {
  const onReorder = props.onReorder ?? jest.fn();
  return {
    onReorder,
    view: renderWithTheme(
      <SortableGrid
        testID="sortable"
        ids={props.ids ?? ["a", "b", "c", "d"]}
        columns={2}
        rowGap={10}
        onReorder={onReorder}
        itemLabel={labelFor}
        estimatedItemHeight={80}
        renderItem={tile}
      />,
    ),
  };
}

async function measuredGrid() {
  const { onReorder, view } = renderGrid();
  await view;
  await layoutContainer(200);
  for (const id of ["a", "b", "c"]) await layoutItem(`tile-${id}`, 80);
  await layoutItem("tile-d", 90);
  return onReorder;
}

describe("SortableGrid — measured layout", () => {
  it("switches to absolute cells sized to the measured columns", async () => {
    await measuredGrid();

    expect(flattenStyle(parentOf(screen.getByTestId("tile-a")).props.style)).toEqual(
      expect.objectContaining({ position: "absolute", width: 100 }),
    );
    // Tallest tile (90) sets the row: 2 rows of 90 + one 10pt gap.
    expect(flattenStyle(screen.getByTestId("sortable").props.style).height).toBe(190);
  });

  it("keeps flowing percentage cells until every tile is measured", async () => {
    const { view } = renderGrid();
    await view;
    await layoutContainer(200);
    await layoutItem("tile-a", 80);

    expect(flattenStyle(parentOf(screen.getByTestId("tile-a")).props.style)).toEqual(
      expect.objectContaining({ width: "50%" }),
    );
    expect(flattenStyle(screen.getByTestId("sortable").props.style)).toEqual(
      expect.objectContaining({ flexDirection: "row", flexWrap: "wrap" }),
    );
  });

  it("ignores a repeated layout of the same size", async () => {
    await measuredGrid();
    const before = worklets.length;
    await layoutContainer(200);
    await layoutItem("tile-a", 80);

    // Neither the width nor the height state changed, so nothing re-rendered.
    expect(worklets.length).toBe(before);
  });

  it("places resting tiles at their slot origins", async () => {
    await measuredGrid();
    const styles = latestStyles(4);

    expect(styles.map((style) => style.zIndex)).toEqual([0, 0, 0, 0]);
    expect(transformOf(styles[3])).toEqual({ translateX: 100, translateY: 100, scale: 1 });
  });

  it("lifts the dragged tile and lets the others settle", async () => {
    const onReorder = await measuredGrid();
    const [panA] = latestPans(4);

    await act(async () => panA?.onActivate?.());
    await act(async () => panA?.onUpdate?.({ translationX: 100, translationY: 0 }));
    const [a, b] = latestStyles(4);

    expect(a.zIndex).toBe(2);
    expect(transformOf(a)).toEqual({ translateX: 100, translateY: 0, scale: 1.04 });
    // b slid back into slot 0 while a hovers over slot 1.
    expect(transformOf(b)).toEqual({ translateX: 0, translateY: 0, scale: 1 });

    await act(async () => panA?.onFinalize?.());
    expect(onReorder).toHaveBeenCalledWith(["b", "a", "c", "d"]);
  });

  it("mirrors the lifted tile in RTL", async () => {
    jest.mocked(useIsRTL).mockReturnValue(true);
    await measuredGrid();
    const [panA] = latestPans(4);

    await act(async () => panA?.onActivate?.());
    await act(async () => panA?.onUpdate?.({ translationX: -100, translationY: 0 }));

    expect(transformOf(latestStyles(4)[0]).translateX).toBe(-100);
  });

  it("does not scale the lifted tile under reduced motion", async () => {
    reducedMotion = true;
    await measuredGrid();
    const [panA] = latestPans(4);

    await act(async () => panA?.onActivate?.());

    expect(transformOf(latestStyles(4)[0]).scale).toBe(1);
    expect(transformOf(latestStyles(4)[1])).toEqual({ translateX: 100, translateY: 0, scale: 1 });
  });

  it("does not tick while the tile stays over its own slot", async () => {
    await measuredGrid();
    const [panA] = latestPans(4);

    await act(async () => panA?.onActivate?.());
    await act(async () => panA?.onUpdate?.({ translationX: 10, translationY: 10 }));

    expect(jest.mocked(triggerHaptic).mock.calls.filter(([type]) => type === "selection")).toEqual(
      [],
    );
  });

  it("ignores updates and drops from a tile that is not lifted", async () => {
    const onReorder = await measuredGrid();
    const [panA, panB] = latestPans(4);

    await act(async () => panB?.onUpdate?.({ translationX: 100, translationY: 100 }));
    await act(async () => panB?.onFinalize?.());
    await act(async () => panA?.onActivate?.());
    await act(async () => panB?.onFinalize?.());

    expect(onReorder).not.toHaveBeenCalled();
    expect(triggerHaptic).not.toHaveBeenCalledWith("light");
  });

  it("starts a drag from slot 0 for a tile that was just removed", async () => {
    const onReorder = jest.fn();
    const { view } = renderGrid({ onReorder });
    const rendered = await view;
    const [, , , panD] = latestPans(4);
    const staleStyle = worklets.at(-1);
    await rendered.rerender(
      <SortableGrid
        testID="sortable"
        ids={["a", "b", "c"]}
        columns={2}
        onReorder={onReorder}
        itemLabel={labelFor}
        renderItem={tile}
      />,
    );

    // A gesture / frame for the unmounted tile still resolves to a slot.
    expect(staleStyle?.()).toEqual({});
    await act(async () => panD?.onActivate?.());
    expect(triggerHaptic).toHaveBeenCalledWith("medium");
    await act(async () => panD?.onFinalize?.());
    // The remaining tiles never moved, so the drop commits nothing.
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("places a measured tile's last frame at slot 0 once it is removed", async () => {
    const onReorder = await measuredGrid();
    const staleD = defined(worklets.at(-1), "tile d style");
    expect(transformOf(staleD())).toEqual({ translateX: 100, translateY: 100, scale: 1 });

    await screen.rerender(
      <SortableGrid
        testID="sortable"
        ids={["a", "b", "c"]}
        columns={2}
        rowGap={10}
        onReorder={onReorder}
        itemLabel={labelFor}
        renderItem={tile}
      />,
    );

    expect(transformOf(staleD())).toEqual({ translateX: 0, translateY: 0, scale: 1 });
  });
});

describe("SortableList — measured layout", () => {
  const rows = (ids: string[]) =>
    renderWithTheme(
      <SortableList
        testID="sortable"
        ids={ids}
        gap={4}
        onReorder={jest.fn()}
        itemLabel={labelFor}
        renderItem={(id) => <Text testID={`row-${id}`}>{id}</Text>}
      />,
    );

  it("stacks measured rows by their own heights", async () => {
    await rows(["a", "b", "c"]);
    await layoutContainer(300);
    await layoutItem("row-a", 40);
    await layoutItem("row-b", 60);
    await layoutItem("row-c", 50);

    expect(flattenStyle(screen.getByTestId("sortable").props.style).height).toBe(158);
    expect(flattenStyle(parentOf(screen.getByTestId("row-a")).props.style)).toEqual(
      expect.objectContaining({ position: "absolute", width: "100%" }),
    );
    expect(latestStyles(3).map((style) => transformOf(style).translateY)).toEqual([0, 44, 108]);
  });

  it("places a measured row's last frame at the top once it is removed", async () => {
    await rows(["a", "b"]);
    await layoutContainer(300);
    await layoutItem("row-a", 40);
    await layoutItem("row-b", 60);
    const staleB = defined(worklets.at(-1), "row b style");
    expect(transformOf(staleB()).translateY).toBe(44);

    await screen.rerender(
      <SortableList
        testID="sortable"
        ids={["a"]}
        gap={4}
        onReorder={jest.fn()}
        itemLabel={labelFor}
        renderItem={(id) => <Text testID={`row-${id}`}>{id}</Text>}
      />,
    );

    expect(transformOf(staleB()).translateY).toBe(0);
  });

  it("lifts a dragged row from its measured offset", async () => {
    await rows(["a", "b"]);
    await layoutContainer(300);
    await layoutItem("row-a", 40);
    await layoutItem("row-b", 60);
    const [, panB] = latestPans(2);

    await act(async () => panB?.onActivate?.());
    await act(async () => panB?.onUpdate?.({ translationX: 0, translationY: -30 }));

    const [, b] = latestStyles(2);
    expect(b.zIndex).toBe(2);
    expect(transformOf(b).translateY).toBe(14);
    expect(transformOf(b).translateX).toBe(0);
  });

  it("starts a drag at offset 0 for a row that was just removed", async () => {
    const onReorder = jest.fn();
    const view = await renderWithTheme(
      <SortableList
        ids={["a", "b"]}
        onReorder={onReorder}
        itemLabel={labelFor}
        renderItem={(id) => <Text>{id}</Text>}
      />,
    );
    const [, panB] = latestPans(2);
    await view.rerender(
      <SortableList
        ids={["a"]}
        onReorder={onReorder}
        itemLabel={labelFor}
        renderItem={(id) => <Text>{id}</Text>}
      />,
    );

    await act(async () => panB?.onActivate?.());
    await act(async () => panB?.onFinalize?.());
    expect(triggerHaptic).toHaveBeenCalledWith("medium");
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("renders an empty list without items", async () => {
    await rows([]);
    await layoutContainer(300);

    expect(screen.getByTestId("sortable").children).toHaveLength(0);
    expect(flattenStyle(screen.getByTestId("sortable").props.style).height).toBe(0);
  });
});

function Harness({
  variant,
  initial,
  onReorder,
}: {
  variant: "grid" | "list";
  initial: string[];
  onReorder?: (next: string[]) => void;
}) {
  const [ids, setIds] = useState(initial);
  const props = {
    ids,
    onReorder: (next: string[]) => {
      onReorder?.(next);
      setIds(next);
    },
    itemLabel: labelFor,
    renderItem: tile,
  };
  return variant === "grid" ? (
    <SortableGrid {...props} columns={2} />
  ) : (
    <SortableList
      {...props}
      renderItem={(id, info) => (
        <View>
          <Text>{id}</Text>
          {info.handle}
        </View>
      )}
    />
  );
}

describe("Sortable keyboard reorder", () => {
  usePlatform({ OS: "web" });

  const press = async (key: string) => {
    let handled: unknown;
    await act(async () => {
      handled = keyHandler?.handler({ key });
    });
    return handled;
  };

  it("does nothing until a tile has focus", async () => {
    const onReorder = jest.fn();
    await renderWithTheme(<Harness variant="grid" initial={["a", "b"]} onReorder={onReorder} />);

    expect(keyHandler?.enabled).toBe(false);
    expect(await press("ArrowRight")).toBeUndefined();
    expect(onReorder).not.toHaveBeenCalled();
  });

  it.each([
    [false, "ArrowRight", ["b", "a", "c", "d"]],
    [true, "ArrowLeft", ["b", "a", "c", "d"]],
    [false, "ArrowDown", ["b", "c", "a", "d"]],
  ] as const)("moves a focused grid tile (rtl=%s, %s)", async (rtl, key, expected) => {
    jest.mocked(useIsRTL).mockReturnValue(rtl);
    const onReorder = jest.fn();
    await renderWithTheme(
      <Harness variant="grid" initial={["a", "b", "c", "d"]} onReorder={onReorder} />,
    );
    await fireEvent(screen.getByTestId("tile-a"), "focus");

    expect(await press(key)).toBe(true);
    expect(onReorder).toHaveBeenCalledWith(expected);
  });

  it.each([
    [false, "ArrowLeft"],
    [true, "ArrowRight"],
  ] as const)("moves a grid tile backwards (rtl=%s, %s)", async (rtl, key) => {
    jest.mocked(useIsRTL).mockReturnValue(rtl);
    const onReorder = jest.fn();
    await renderWithTheme(<Harness variant="grid" initial={["a", "b"]} onReorder={onReorder} />);
    await fireEvent(screen.getByTestId("tile-b"), "focus");

    await press(key);
    expect(onReorder).toHaveBeenCalledWith(["b", "a"]);
  });

  it("moves a grid tile up a row", async () => {
    const onReorder = jest.fn();
    await renderWithTheme(
      <Harness variant="grid" initial={["a", "b", "c"]} onReorder={onReorder} />,
    );
    await fireEvent(screen.getByTestId("tile-c"), "focus");

    await press("ArrowUp");
    expect(onReorder).toHaveBeenCalledWith(["c", "a", "b"]);
  });

  it("stays put at the grid edge without a haptic or a reorder", async () => {
    const onReorder = jest.fn();
    await renderWithTheme(<Harness variant="grid" initial={["a", "b"]} onReorder={onReorder} />);
    await fireEvent(screen.getByTestId("tile-a"), "focus");

    expect(await press("ArrowLeft")).toBe(true);
    expect(onReorder).not.toHaveBeenCalled();
    expect(triggerHaptic).not.toHaveBeenCalled();
  });

  it("leaves other keys and list side-arrows to the page", async () => {
    await renderWithTheme(<Harness variant="list" initial={["a", "b"]} />);
    await fireEvent(screen.getByTestId("sortable-handle-a"), "focus");

    expect(await press("ArrowRight")).toBeUndefined();
    expect(await press("Enter")).toBeUndefined();
  });

  it("tracks focus across tiles and clears it when the focused tile blurs", async () => {
    await renderWithTheme(<Harness variant="grid" initial={["a", "b"]} />);

    await fireEvent(screen.getByTestId("tile-a"), "focus");
    expect(keyHandler?.enabled).toBe(true);
    // A blur from another tile does not steal the current focus.
    await fireEvent(screen.getByTestId("tile-b"), "blur");
    expect(keyHandler?.enabled).toBe(true);
    await fireEvent(screen.getByTestId("tile-a"), "blur");
    expect(keyHandler?.enabled).toBe(false);
  });

  it("ignores keys for a focused tile that has since been removed", async () => {
    const onReorder = jest.fn();
    const view = await renderWithTheme(
      <SortableGrid
        ids={["a", "b"]}
        columns={2}
        onReorder={onReorder}
        itemLabel={labelFor}
        renderItem={tile}
      />,
    );
    await fireEvent(screen.getByTestId("tile-a"), "focus");
    await view.rerender(
      <SortableGrid
        ids={["b"]}
        columns={2}
        onReorder={onReorder}
        itemLabel={labelFor}
        renderItem={tile}
      />,
    );

    expect(await press("ArrowRight")).toBe(true);
    expect(onReorder).not.toHaveBeenCalled();
    expect(triggerHaptic).not.toHaveBeenCalled();
  });

  describe("with a DOM document", () => {
    const g = globalThis as { document?: unknown };
    /** Just enough DOM for the theme provider's CSS variables and the focus check. */
    const fakeDocument = (activeElement: unknown) => ({
      activeElement,
      documentElement: { style: { setProperty: () => {} } },
    });
    afterEach(() => {
      delete g.document;
    });

    it("refocuses the moved element when React moved focus away", async () => {
      const handle = { focus: jest.fn() };
      g.document = fakeDocument(handle);
      await renderWithTheme(
        <Harness
          variant="grid"
          initial={["a", "b"]}
          onReorder={() => {
            g.document = fakeDocument(null);
          }}
        />,
      );
      await fireEvent(screen.getByTestId("tile-a"), "focus");

      await press("ArrowRight");
      expect(handle.focus).toHaveBeenCalledTimes(1);
    });

    it("leaves focus alone when it never moved", async () => {
      const handle = { focus: jest.fn() };
      g.document = fakeDocument(handle);
      await renderWithTheme(<Harness variant="grid" initial={["a", "b"]} />);
      await fireEvent(screen.getByTestId("tile-a"), "focus");

      await press("ArrowRight");
      expect(handle.focus).not.toHaveBeenCalled();
    });

    it("tolerates an element without focus()", async () => {
      g.document = fakeDocument({});
      const onReorder = jest.fn(() => {
        g.document = fakeDocument(null);
      });
      await renderWithTheme(<Harness variant="grid" initial={["a", "b"]} onReorder={onReorder} />);
      await fireEvent(screen.getByTestId("tile-a"), "focus");

      await press("ArrowRight");
      expect(onReorder).toHaveBeenCalledWith(["b", "a"]);
    });

    it("skips refocusing once the document is gone", async () => {
      const handle = { focus: jest.fn() };
      g.document = fakeDocument(handle);
      await renderWithTheme(
        <Harness
          variant="grid"
          initial={["a", "b"]}
          onReorder={() => {
            delete g.document;
          }}
        />,
      );
      await fireEvent(screen.getByTestId("tile-a"), "focus");

      await press("ArrowRight");
      expect(handle.focus).not.toHaveBeenCalled();
    });
  });
});
