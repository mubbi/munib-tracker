import { act, fireEvent, screen } from "@testing-library/react-native";

import { withAlpha } from "@/constants/theme";
import en from "@/i18n/en.json";
import { mockGestures } from "@/test-support/mocks/gesture-handler";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { mergeVisibleOrder, moveItem, OrderedListEditor, toggleItem } from "./ordered-list-editor";

/** True → no mounted `ToastProvider` (`useToast` throws, `useOptionalToast` is null). */
let mockNoToast = false;
jest.mock("@/providers/toast-provider", () => {
  const { toastProviderMock } = require("@/test-support/mocks/toast-provider");
  return {
    ...toastProviderMock,
    useToast: () => {
      if (mockNoToast) throw new Error("useToast must be used within ToastProvider");
      return toastProviderMock.useToast();
    },
    useOptionalToast: () => {
      const toast = toastProviderMock.useOptionalToast();
      return mockNoToast ? null : toast;
    },
  };
});

/** True → the real theme tokens with `isDark` flipped on. */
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

const TINT = "#336699";
const iconFor = (id: string) =>
  id === "plain" ? undefined : { icon: "star" as never, tint: TINT };
/** Host views painted as an icon well for `TINT` at the given background alpha. */
const iconWells = (alpha: number) =>
  screen.container.queryAll(
    (node) =>
      typeof node.type === "string" &&
      flattenStyle(node.props.style).backgroundColor === withAlpha(TINT, alpha),
  );

describe("moveItem / toggleItem / mergeVisibleOrder", () => {
  it("swaps neighbours and ignores out-of-range moves", () => {
    expect(moveItem(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveItem(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });

  it("hides ids and re-adds them at the end", () => {
    expect(toggleItem(["a", "b"], "a", false)).toEqual(["b"]);
    expect(toggleItem(["b"], "a", true)).toEqual(["b", "a"]);
    expect(toggleItem(["a"], "a", true)).toEqual(["a"]);
  });

  it("keeps ids this device can't show at the end of the stored order", () => {
    // `tv-only` is stored but not available here; the visible ids take the new order.
    expect(mergeVisibleOrder(["a", "tv-only", "b"], ["b", "a"], ["a", "b", "c"])).toEqual([
      "b",
      "a",
      "tv-only",
    ]);
  });
});

describe("OrderedListEditor", () => {
  const labelFor = (id: string) => id.toUpperCase();
  beforeEach(() => {
    jest.clearAllMocks();
    mockNoToast = false;
    mockDark = false;
  });

  const rowFor = (label: string) => screen.getByLabelText(label);

  it("shows a drag handle per row instead of an overflow menu", async () => {
    await renderWithTheme(
      <OrderedListEditor
        order={["read", "learn"]}
        allIds={["read", "learn"]}
        labelFor={labelFor}
        onChange={jest.fn()}
      />,
    );

    expect(
      screen.getByTestId("sortable-handle-read", { includeHiddenElements: true }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("More options for READ")).toBeNull();
    // Ordering-only lists offer no remove.
    expect(screen.queryByLabelText(`${en.homeCustomize.remove}: READ`)).toBeNull();
  });

  it("moves a row with its Move up / Move down actions", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <OrderedListEditor
        order={["read", "learn", "listen"]}
        allIds={["read", "learn", "listen"]}
        labelFor={labelFor}
        onChange={onChange}
      />,
    );

    const actions = rowFor("READ").props.accessibilityActions as { name: string; label: string }[];
    expect(actions.map((a) => a.label)).toEqual([en.zikr.moveDown]);

    await fireEvent(rowFor("LISTEN"), "accessibilityAction", {
      nativeEvent: { actionName: "moveEarlier" },
    });
    expect(onChange).toHaveBeenCalledWith(["read", "listen", "learn"]);
  });

  it("removes inline with an Undo toast, and re-adds from Hidden", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <OrderedListEditor
        order={["a", "c"]}
        allIds={["a", "b", "c"]}
        labelFor={labelFor}
        removable
        onChange={onChange}
      />,
    );

    await fireEvent.press(screen.getByLabelText(`${en.homeCustomize.remove}: A`));
    expect(onChange).toHaveBeenLastCalledWith(["c"]);
    const [title, options] = mockToast.show.mock.calls.at(-1) ?? [];
    expect(title).toBe("A removed");
    options.action.onPress();
    expect(onChange).toHaveBeenLastCalledWith(["a", "c"]);

    expect(screen.getByText(en.settings.reorder.hidden)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(`${en.homeCustomize.add}: B`));
    expect(onChange).toHaveBeenLastCalledWith(["a", "c", "b"]);
  });

  it("offers Remove as a row accessibility action when removable", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <OrderedListEditor
        order={["a", "b"]}
        allIds={["a", "b"]}
        labelFor={labelFor}
        removable
        onChange={onChange}
      />,
    );

    await fireEvent(rowFor("B"), "accessibilityAction", { nativeEvent: { actionName: "remove" } });

    expect(onChange).toHaveBeenCalledWith(["a"]);
  });

  it("removes without an Undo toast when no toast host is mounted", async () => {
    mockNoToast = true;
    const onChange = jest.fn();
    await renderWithTheme(
      <OrderedListEditor
        order={["a", "b"]}
        allIds={["a", "b"]}
        labelFor={labelFor}
        removable
        onChange={onChange}
      />,
    );

    await fireEvent.press(screen.getByLabelText(`${en.homeCustomize.remove}: A`));

    expect(onChange).toHaveBeenCalledWith(["b"]);
    expect(mockToast.show).not.toHaveBeenCalled();
  });

  it("draws an icon well per row that has an icon (light tint)", async () => {
    await renderWithTheme(
      <OrderedListEditor
        order={["a", "plain"]}
        allIds={["a", "plain", "b", "c"]}
        labelFor={labelFor}
        iconFor={iconFor}
        removable
        onChange={jest.fn()}
      />,
    );

    // Visible "a" + hidden "b" and "c"; "plain" has no icon.
    expect(iconWells(0.12)).toHaveLength(3);
    expect(iconWells(0.2)).toHaveLength(0);
  });

  it("uses the stronger icon-well tint in dark mode", async () => {
    mockDark = true;
    await renderWithTheme(
      <OrderedListEditor
        order={["a"]}
        allIds={["a"]}
        labelFor={labelFor}
        iconFor={iconFor}
        onChange={jest.fn()}
      />,
    );

    expect(iconWells(0.2)).toHaveLength(1);
    expect(iconWells(0.12)).toHaveLength(0);
  });

  it("lists only the Hidden group when every row is hidden, divided by hairlines", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <OrderedListEditor
        order={[]}
        allIds={["a", "b"]}
        labelFor={labelFor}
        removable
        onChange={onChange}
      />,
    );

    expect(screen.queryByLabelText(`${en.homeCustomize.remove}: A`)).toBeNull();
    expect(screen.queryByTestId("sortable-handle-a", { includeHiddenElements: true })).toBeNull();
    // Second hidden row gets a hairline divider; the first does not.
    const second = screen.getByText("B").parent;
    expect(flattenStyle(second?.props.style).borderTopWidth).toBeGreaterThan(0);
    expect(flattenStyle(screen.getByText("A").parent?.props.style).borderTopWidth).toBeUndefined();
    await fireEvent.press(screen.getByLabelText(`${en.homeCustomize.add}: B`));
    expect(onChange).toHaveBeenCalledWith(["b"]);
  });

  it("lifts the dragged row onto the card surface while it is active", async () => {
    await renderWithTheme(
      <OrderedListEditor
        order={["read", "learn"]}
        allIds={["read", "learn"]}
        labelFor={labelFor}
        onChange={jest.fn()}
      />,
    );
    expect(flattenStyle(rowFor("LEARN").props.style).borderRadius).toBeUndefined();

    // The last pan config belongs to the last row ("learn").
    await act(async () => mockGestures.pan?.onActivate?.());

    expect(flattenStyle(rowFor("LEARN").props.style).borderRadius).toBeGreaterThan(0);
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("moves a row up and dims the edge controls", async () => {
      const onChange = jest.fn();
      await renderWithTheme(
        <OrderedListEditor
          order={["read", "learn"]}
          allIds={["read", "learn"]}
          labelFor={labelFor}
          iconFor={iconFor}
          onChange={onChange}
        />,
      );
      expect(screen.getByLabelText(`${en.zikr.moveUp}: READ`)).toBeDisabled();
      expect(iconWells(0.12)).toHaveLength(2);

      await fireEvent.press(screen.getByLabelText(`${en.zikr.moveUp}: LEARN`));

      expect(onChange).toHaveBeenCalledWith(["learn", "read"]);
    });

    it("shows icons in the Available list", async () => {
      await renderWithTheme(
        <OrderedListEditor
          order={[]}
          allIds={["a", "b"]}
          labelFor={labelFor}
          iconFor={iconFor}
          removable
          onChange={jest.fn()}
        />,
      );

      expect(screen.getByText(en.homeCustomize.available)).toBeTruthy();
      expect(iconWells(0.12)).toHaveLength(2);
    });

    it("keeps one Up / Down button per row for the D-pad", async () => {
      const onChange = jest.fn();
      await renderWithTheme(
        <OrderedListEditor
          order={["read", "learn"]}
          allIds={["read", "learn"]}
          labelFor={labelFor}
          onChange={onChange}
        />,
      );
      expect(
        screen.queryByTestId("sortable-handle-read", { includeHiddenElements: true }),
      ).toBeNull();
      await fireEvent.press(screen.getByLabelText(`${en.zikr.moveDown}: READ`));
      expect(onChange).toHaveBeenCalledWith(["learn", "read"]);
    });

    it("removes and re-adds from the Available list", async () => {
      const onChange = jest.fn();
      await renderWithTheme(
        <OrderedListEditor
          order={["a"]}
          allIds={["a", "b"]}
          labelFor={labelFor}
          removable
          onChange={onChange}
        />,
      );
      await fireEvent.press(screen.getByLabelText(`${en.homeCustomize.remove}: A`));
      expect(onChange).toHaveBeenLastCalledWith([]);
      await fireEvent.press(screen.getByLabelText(`${en.homeCustomize.add}: B`));
      expect(onChange).toHaveBeenLastCalledWith(["a", "b"]);
    });
  });
});
