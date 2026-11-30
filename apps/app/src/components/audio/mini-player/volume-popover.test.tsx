import { act, fireEvent, screen } from "@testing-library/react-native";
import { View } from "react-native";

import { VolumePopover } from "@/components/audio/mini-player/volume-popover";
import { ancestorProps } from "@/test-support/fiber";
import { setMockLiquidGlass } from "@/test-support/mocks/glass-surface";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/components/ui/glass-surface", () => {
  const { createElement } = require("react");
  const { View: RNView } = require("react-native");
  const { glassSurfaceMock } = require("@/test-support/mocks/glass-surface");
  return Object.defineProperties(
    {
      GlassSurface: ({ children, style }: { children?: unknown; style?: unknown }) =>
        createElement(RNView, { testID: "volume-glass", style }, children),
      GlassControl: ({ children }: { children?: unknown }) => children,
    },
    Object.getOwnPropertyDescriptors(glassSurfaceMock),
  );
});

type HoverProps = { onHoverIn: () => void; onHoverOut: () => void };

const onChange = jest.fn();

function renderPopover(volume = 0.5) {
  return renderWithTheme(
    <VolumePopover
      volume={volume}
      onChange={onChange}
      trackColor="#111111"
      fillColor="#222222"
      thumbColor="#333333"
      iconColor="#444444"
      popupBackground="#ffffff"
      popupBorder="#555555"
    />,
  );
}

const volumeButton = () => screen.getByRole("button", { name: "Volume" });
const querySlider = () =>
  screen
    .queryAllByLabelText("Volume", { includeHiddenElements: true })
    .find((node) => node.props.accessibilityRole === "adjustable") ?? null;
function slider() {
  const node = querySlider();
  if (!node) throw new Error("volume slider is closed");
  return node;
}

/** Synthetic touch carrying the `touchHistory` PanResponder reads. */
function touch(y: number, timestamp: number) {
  return {
    nativeEvent: { locationX: 0, locationY: y, pageX: 0, pageY: y, timestamp, touches: [] },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: timestamp,
      touchBank: [
        {
          touchActive: true,
          startPageX: 0,
          startPageY: y,
          startTimeStamp: timestamp,
          currentPageX: 0,
          currentPageY: y,
          currentTimeStamp: timestamp,
          previousPageX: 0,
          previousPageY: y,
          previousTimeStamp: timestamp,
        },
      ],
    },
  };
}

beforeEach(() => {
  onChange.mockClear();
  setMockLiquidGlass(false);
});

describe("VolumePopover on native", () => {
  afterEach(() => jest.restoreAllMocks());

  it("opens the slider in a bottom sheet and closes it from the sheet", async () => {
    await renderPopover();
    expect(querySlider()).toBeNull();
    await fireEvent.press(volumeButton());
    expect(screen.getByTestId("sheet")).toBeTruthy();
    expect(volumeButton().props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(querySlider()).toBeNull();
  });

  it("maps drags against the measured track window", async () => {
    jest.spyOn(View.prototype, "measureInWindow").mockImplementation((cb) => cb(0, 100, 10, 200));
    await renderPopover();
    await fireEvent.press(volumeButton());
    // Track measured at y = 100, height = 200 → pageY 150 is 75%.
    await fireEvent(slider(), "responderGrant", touch(150, 1));
    expect(onChange).toHaveBeenLastCalledWith(0.75);
    await fireEvent(slider(), "responderRelease", touch(150, 2));
    expect(slider().props.accessibilityValue.now).toBe(50);
  });

  it("keeps the default track window when the measurement has no height", async () => {
    jest.spyOn(View.prototype, "measureInWindow").mockImplementation((cb) => cb(0, 100, 10, 0));
    await renderPopover();
    await fireEvent.press(volumeButton());
    // Default track window: y = 0, height = 88 → pageY 22 is 75%.
    await fireEvent(slider(), "responderGrant", touch(22, 1));
    expect(onChange).toHaveBeenLastCalledWith(0.75);
  });
});

describe("VolumePopover on web", () => {
  usePlatform({ OS: "web" });

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const anchor = () =>
    ancestorProps<HoverProps>(
      volumeButton(),
      (props) => "dir" in props && typeof props.onHoverIn === "function",
    );
  const hoverIn = () => act(async () => anchor().onHoverIn());
  const hoverOut = () => act(async () => anchor().onHoverOut());
  const elapse = (ms: number) =>
    act(async () => {
      jest.advanceTimersByTime(ms);
    });

  it("floats the slider over a frosted wash when Liquid Glass is unavailable", async () => {
    await renderPopover();
    await hoverIn();
    expect(slider()).toBeTruthy();
    // Wash view + slider inside the glass surface.
    expect(screen.getByTestId("volume-glass").children).toHaveLength(2);
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("drops the wash on real Liquid Glass", async () => {
    setMockLiquidGlass(true);
    await renderPopover();
    await hoverIn();
    expect(slider()).toBeTruthy();
    expect(screen.getByTestId("volume-glass").children).toHaveLength(1);
  });

  it("restarts the close delay when the pointer leaves again", async () => {
    await renderPopover();
    await hoverIn();
    await hoverOut();
    await elapse(100);
    await hoverOut();
    await elapse(100);
    // 200 ms since the first leave, but only 100 ms since the second.
    expect(slider()).toBeTruthy();
    await elapse(100);
    expect(querySlider()).toBeNull();
  });

  it("toggles the popover from the icon", async () => {
    await renderPopover();
    await fireEvent.press(volumeButton());
    expect(slider()).toBeTruthy();
    await fireEvent.press(volumeButton());
    expect(querySlider()).toBeNull();
  });
});
