import { act } from "@testing-library/react-native";
import type { RefObject } from "react";
import { AccessibilityInfo, type ScrollViewInstance, type ViewInstance } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { usePlatformSwitch } from "@/test-support/platform";
import { renderHookWithTheme } from "@/test-support/render";

import { useRevealOnShow } from "./use-reveal-on-show";

type FakeTarget = {
  measureLayout: jest.Mock;
  scrollIntoView?: jest.Mock;
  focus?: jest.Mock;
};

function fakeTarget(y = 200): FakeTarget {
  return {
    measureLayout: jest.fn((_node: number, onSuccess: (x: number, y: number) => void) =>
      onSuccess(0, y),
    ),
    scrollIntoView: jest.fn(),
    focus: jest.fn(),
  };
}

function fakeScroll() {
  const scroll = { scrollTo: jest.fn() };
  const ref = {
    current: scroll as unknown as ScrollViewInstance,
  } as RefObject<ScrollViewInstance | null>;
  return { scroll, ref };
}

async function setup(scrollRef?: RefObject<ScrollViewInstance | null>, target?: FakeTarget) {
  const { result } = await renderHookWithTheme(() => useRevealOnShow(scrollRef));
  if (target) {
    (result.current.targetRef as { current: ViewInstance | null }).current =
      target as unknown as ViewInstance;
  }
  return result;
}

async function revealNow(result: { current: ReturnType<typeof useRevealOnShow> }) {
  await act(async () => {
    result.current.reveal();
    jest.runOnlyPendingTimers();
  });
}

let findNode: jest.SpyInstance;
let focus: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  findNode = jest.spyOn(require("react-native"), "findNodeHandle").mockReturnValue(42);
  focus = jest.spyOn(AccessibilityInfo, "setAccessibilityFocus").mockImplementation(() => {});
  focus.mockClear();
  findNode.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("useRevealOnShow", () => {
  const onPlatform = usePlatformSwitch();

  it("does nothing before the target is mounted", async () => {
    const { ref, scroll } = fakeScroll();
    const result = await setup(ref);
    await revealNow(result);
    expect(scroll.scrollTo).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it("waits a frame, scrolls the heading into view with a margin and focuses it", async () => {
    onPlatform({ OS: "ios" });
    const { ref, scroll } = fakeScroll();
    const target = fakeTarget(200);
    const result = await setup(ref, target);
    result.current.reveal();
    expect(scroll.scrollTo).not.toHaveBeenCalled();
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(target.measureLayout).toHaveBeenCalledWith(
      42,
      expect.any(Function),
      expect.any(Function),
    );
    expect(scroll.scrollTo).toHaveBeenCalledWith({ y: 184, animated: true });
    expect(focus).toHaveBeenCalledWith(42);
  });

  it("never scrolls above the top and jumps without animation under reduced motion", async () => {
    onPlatform({ OS: "android" });
    jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    const { ref, scroll } = fakeScroll();
    const target = fakeTarget(4);
    const result = await setup(ref, target);
    await revealNow(result);
    expect(scroll.scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    // The measure-failure callback is a no-op.
    const onFail = target.measureLayout.mock.calls[0]?.[2] as () => unknown;
    expect(onFail()).toBeUndefined();
  });

  it("only moves focus without a scroll view", async () => {
    onPlatform({ OS: "ios" });
    const target = fakeTarget();
    const result = await setup(undefined, target);
    await revealNow(result);
    expect(target.measureLayout).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledWith(42);
  });

  it("skips scrolling and focus when no native node can be found", async () => {
    onPlatform({ OS: "ios" });
    findNode.mockReturnValue(null);
    const { ref, scroll } = fakeScroll();
    const target = fakeTarget();
    const result = await setup(ref, target);
    await revealNow(result);
    expect(target.measureLayout).not.toHaveBeenCalled();
    expect(scroll.scrollTo).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it("skips scrolling when the scroll ref is empty", async () => {
    onPlatform({ OS: "ios" });
    const target = fakeTarget();
    const result = await setup({ current: null }, target);
    await revealNow(result);
    expect(target.measureLayout).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledWith(42);
  });

  it("uses the DOM on web: smooth scroll into view, then focus without scrolling", async () => {
    onPlatform({ OS: "web" });
    const target = fakeTarget();
    const result = await setup(undefined, target);
    await revealNow(result);
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(target.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(focus).not.toHaveBeenCalled();
  });

  it("scrolls instantly on web under reduced motion and tolerates missing DOM methods", async () => {
    onPlatform({ OS: "web" });
    jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    const target = fakeTarget();
    const result = await setup(undefined, target);
    await revealNow(result);
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" });

    const bare: FakeTarget = { measureLayout: jest.fn() };
    (result.current.targetRef as { current: ViewInstance | null }).current =
      bare as unknown as ViewInstance;
    await expect(revealNow(result)).resolves.toBeUndefined();
    expect(bare.measureLayout).not.toHaveBeenCalled();
  });
});
