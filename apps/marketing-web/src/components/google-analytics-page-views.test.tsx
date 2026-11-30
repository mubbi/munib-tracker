import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pathname: "/en/features",
  gaId: "G-TEST123" as string | null,
  trackGtagPageView: vi.fn(),
  trackScrollDepth: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/gtag", () => ({
  getGaMeasurementId: () => mocks.gaId,
  trackGtagPageView: mocks.trackGtagPageView,
}));
vi.mock("@/lib/analytics", () => ({ trackScrollDepth: mocks.trackScrollDepth }));

import {
  GoogleAnalyticsPageViews,
  SCROLL_MILESTONES,
  scrolledPercent,
} from "./google-analytics-page-views";

let frames: FrameRequestCallback[] = [];

/** Puts the page at `percent` of its scrollable height and fires a scroll event. */
function scrollTo(percent: number) {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: 2000,
  });
  Object.defineProperty(window, "scrollY", { configurable: true, value: percent * 10 });
  window.dispatchEvent(new Event("scroll"));
}

function flushFrames() {
  const pending = frames;
  frames = [];
  for (const cb of pending) cb(0);
}

beforeEach(() => {
  mocks.pathname = "/en/features";
  mocks.gaId = "G-TEST123";
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.push(cb);
    return frames.length;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  mocks.trackGtagPageView.mockReset();
  mocks.trackScrollDepth.mockReset();
});

describe("scrolledPercent", () => {
  it("is 100 when the page does not scroll", () => {
    expect(scrolledPercent(0, 800, 800)).toBe(100);
    expect(scrolledPercent(0, 900, 800)).toBe(100);
  });

  it("rounds the scrolled share and caps it at 100", () => {
    expect(scrolledPercent(333, 1000, 2000)).toBe(33);
    expect(scrolledPercent(5000, 1000, 2000)).toBe(100);
  });
});

describe("GoogleAnalyticsPageViews", () => {
  it("renders nothing and tracks nothing without a measurement id", () => {
    mocks.gaId = null;
    const { container } = render(<GoogleAnalyticsPageViews />);
    expect(container).toBeEmptyDOMElement();
    scrollTo(100);
    expect(frames).toHaveLength(0);
    expect(mocks.trackGtagPageView).not.toHaveBeenCalled();
    expect(mocks.trackScrollDepth).not.toHaveBeenCalled();
  });

  it("sends a page view for the pathname and again on navigation", () => {
    const { rerender } = render(<GoogleAnalyticsPageViews />);
    expect(mocks.trackGtagPageView).toHaveBeenCalledWith("/en/features");
    mocks.pathname = "/en/about";
    rerender(<GoogleAnalyticsPageViews />);
    expect(mocks.trackGtagPageView).toHaveBeenLastCalledWith("/en/about");
    expect(mocks.trackGtagPageView).toHaveBeenCalledTimes(2);
  });

  it("reports each scroll milestone once, throttled to one frame", () => {
    render(<GoogleAnalyticsPageViews />);
    scrollTo(30);
    scrollTo(30);
    expect(frames).toHaveLength(1);
    flushFrames();
    expect(mocks.trackScrollDepth.mock.calls).toEqual([[25]]);

    scrollTo(60);
    flushFrames();
    scrollTo(60);
    flushFrames();
    expect(mocks.trackScrollDepth.mock.calls).toEqual([[25], [50]]);
  });

  it("stops listening once every milestone is sent", () => {
    render(<GoogleAnalyticsPageViews />);
    scrollTo(100);
    flushFrames();
    expect(mocks.trackScrollDepth.mock.calls).toEqual(SCROLL_MILESTONES.map((m) => [m]));
    scrollTo(100);
    expect(frames).toHaveLength(0);
  });

  it("restarts the milestones on a new page and detaches on unmount", () => {
    const { rerender, unmount } = render(<GoogleAnalyticsPageViews />);
    scrollTo(30);
    flushFrames();
    mocks.pathname = "/en/faq";
    rerender(<GoogleAnalyticsPageViews />);
    scrollTo(30);
    flushFrames();
    expect(mocks.trackScrollDepth.mock.calls).toEqual([[25], [25]]);
    unmount();
    scrollTo(90);
    expect(frames).toHaveLength(0);
  });
});
