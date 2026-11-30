import { act, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { flattenStaggerChildren, Stagger } from "@/components/ui/stagger";
import { resetExpoRouterMock, setMockPathname } from "@/test-support/mocks/expo-router";
import { parentOf } from "@/test-support/queries";
import { flattenStyle } from "@/test-support/style";

// jest.setup stubs Stagger globally; this suite exercises the real one.
jest.unmock("@/components/ui/stagger");
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const stagger = (entranceKey: string | undefined, labels = ["A", "B"]) => (
  <Stagger entranceKey={entranceKey}>
    {labels.map((label) => (
      <Text key={label}>{label}</Text>
    ))}
  </Stagger>
);

/** A revealed item renders its child directly in the full-width slot (no Animated wrapper). */
const isRevealed = (label: string) =>
  flattenStyle(parentOf(screen.getByText(label)).props.style).width === "100%";

const advance = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  resetExpoRouterMock();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("flattenStaggerChildren — text children", () => {
  it("keys unkeyed text and numbers by their slot", () => {
    const items = flattenStaggerChildren(["intro", <Text key="card">Card</Text>, 7]);

    expect(items.map((item) => item.key)).toEqual(["0", ".$card", "2"]);
    expect(items[0]?.node).toBe("intro");
    expect(items[2]?.node).toBe(7);
  });
});

describe("Stagger without an entrance key", () => {
  beforeEach(() => setMockPathname(""));

  it("replays the cascade on every mount because nothing can remember it", async () => {
    const { unmount } = await render(stagger(""));
    await advance(600);
    expect(isRevealed("A")).toBe(true);
    await unmount();

    await render(stagger(""));

    expect(isRevealed("A")).toBe(false);
  });

  it("falls back to an empty pathname and still finishes on a child-count change", async () => {
    const { rerender } = await render(stagger(undefined));

    await rerender(stagger(undefined, ["A", "B", "C"]));

    expect(isRevealed("C")).toBe(true);
  });
});

describe("Stagger interrupted timing", () => {
  it("keeps an item hidden when its timing animation is cancelled", async () => {
    jest.spyOn(Reanimated, "withTiming").mockImplementation((value, _config, callback) => {
      callback?.(false);
      return value;
    });
    await render(stagger("stagger-edge-cancelled"));

    expect(isRevealed("A")).toBe(false);
  });
});
