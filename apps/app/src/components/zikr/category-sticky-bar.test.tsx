import { act, fireEvent, screen } from "@testing-library/react-native";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { Text } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { ancestorProps } from "@/test-support/fiber";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { CategoryStickyBar, useStickyListHeader } from "./category-sticky-bar";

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

const layout = (height: number) =>
  ({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }) as LayoutChangeEvent;
const scroll = (y: number) =>
  ({ nativeEvent: { contentOffset: { x: 0, y } } }) as NativeSyntheticEvent<NativeScrollEvent>;

afterEach(() => {
  jest.restoreAllMocks();
  mockTheme.dark = false;
});

describe("useStickyListHeader", () => {
  it("stays unstuck until the header has been measured", async () => {
    const { result } = await renderHookWithTheme(() => useStickyListHeader());
    await act(async () => result.current.onScroll(scroll(500)));
    expect(result.current.stuck).toBe(false);
  });

  it("sticks once the header scrolls away and unsticks when it returns", async () => {
    const { result } = await renderHookWithTheme(() => useStickyListHeader());
    await act(async () => result.current.onHeaderLayout(layout(200)));
    await act(async () => result.current.onScroll(scroll(100)));
    expect(result.current.stuck).toBe(false);
    await act(async () => result.current.onScroll(scroll(300)));
    expect(result.current.stuck).toBe(true);
    const handlers = result.current;
    // Crossing nothing keeps the same state (and the same handler identity).
    await act(async () => result.current.onScroll(scroll(400)));
    expect(result.current.stuck).toBe(true);
    expect(result.current.onScroll).toBe(handlers.onScroll);
    await act(async () => result.current.onScroll(scroll(0)));
    expect(result.current.stuck).toBe(false);
  });
});

type BarProps = Parameters<typeof CategoryStickyBar>[0];

async function renderBar(overrides: Partial<BarProps> = {}) {
  const onChangeQuery = jest.fn();
  const props: BarProps = {
    visible: true,
    query: "",
    onChangeQuery,
    placeholder: "Search adhkar",
    children: <Text>Chips</Text>,
    ...overrides,
  };
  const view = await renderWithTheme(<CategoryStickyBar {...props} />);
  return { onChangeQuery, view, props };
}

describe("CategoryStickyBar", () => {
  it("renders nothing while hidden with search closed", async () => {
    await renderBar({ visible: false });
    expect(screen.queryByText("Chips")).toBeNull();
  });

  it("shows the compact controls with a search button that opens the field", async () => {
    await renderBar();
    expect(screen.getByText("Chips")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Search adhkar"));
    expect(screen.queryByText("Chips")).toBeNull();
    expect(screen.getByPlaceholderText("Search adhkar")).toBeTruthy();
  });

  it("opens with a query typed in the header and clears it on close", async () => {
    const { onChangeQuery } = await renderBar({ query: "subhan" });
    expect(screen.getByDisplayValue("subhan")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Close search"));
    expect(onChangeQuery).toHaveBeenCalledWith("");
    expect(screen.getByText("Chips")).toBeTruthy();
  });

  it("stays up while the search is open even if the header scrolls back", async () => {
    const { view, props } = await renderBar();
    await fireEvent.press(screen.getByLabelText("Search adhkar"));
    await view.rerender(<CategoryStickyBar {...props} visible={false} />);
    expect(screen.getByPlaceholderText("Search adhkar")).toBeTruthy();
  });

  it("animates in and out unless reduced motion is on", async () => {
    await renderBar();
    const animated = () =>
      ancestorProps(screen.getByText("Chips"), (p) => "entering" in p && "exiting" in p);
    expect(animated().entering).toBeDefined();
    await screen.unmount();
    jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    await renderBar();
    expect(animated().entering).toBeUndefined();
    expect(animated().exiting).toBeUndefined();
  });

  it("uses a denser backdrop in light mode than in dark mode", async () => {
    await renderBar();
    const style = () =>
      flattenStyle(
        ancestorProps(screen.getByText("Chips"), (p) => "entering" in p && "exiting" in p).style,
      );
    const light = style().backgroundColor;
    await screen.unmount();
    mockTheme.dark = true;
    await renderBar();
    expect(style().backgroundColor).not.toBe(light);
  });
});
