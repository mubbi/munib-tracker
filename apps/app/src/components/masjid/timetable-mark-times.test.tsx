import { act, fireEvent, screen } from "@testing-library/react-native";
import {
  type GestureResponderEvent,
  Image,
  PanResponder,
  type PanResponderGestureState,
} from "react-native";

import { TimetableMarkTimes } from "@/components/masjid/timetable-mark-times";
import { deferred } from "@/test-support/async";
import { lastCallArgs } from "@/test-support/mock-calls";
import { usePlatform } from "@/test-support/platform";
import { parentOf, queryHostsByType } from "@/test-support/queries";
import { renderWithProviders } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/lib/timetable-ocr", () => ({
  readMarkedTime: jest.fn(async () => null),
  releaseRegionReader: jest.fn(async () => undefined),
}));

const ocrModule = jest.requireMock("@/lib/timetable-ocr") as {
  releaseRegionReader: jest.Mock;
};

beforeEach(() => {
  jest.spyOn(Image, "getSize").mockImplementation((_uri, ok) => ok?.(400, 800));
});

afterEach(() => jest.restoreAllMocks());

/** The time field of a Salah (its chip carries the same name). */
const field = (prayer: string) =>
  screen.getAllByLabelText(prayer).find((node) => node.type === "TextInput") ??
  screen.getByLabelText(`${prayer} (field)`);

function setup(initial = {}) {
  const onDone = jest.fn();
  const onCancel = jest.fn();
  return {
    onDone,
    onCancel,
    render: () =>
      renderWithProviders(
        <TimetableMarkTimes
          photoUri="file:///board.jpg"
          ocr={null}
          initial={initial}
          onDone={onDone}
          onCancel={onCancel}
        />,
      ),
  };
}

describe("TimetableMarkTimes (guided import)", () => {
  it("starts at the first Salah the automatic read missed", async () => {
    await setup({ fajr: "05:00" }).render();
    expect(screen.getByText("Drag a box around the time for Dhuhr")).toBeTruthy();
    expect(screen.getByDisplayValue("05:00")).toBeTruthy();
  });

  it("hands the typed and pre-filled times on for review", async () => {
    const { onDone, render } = setup({ fajr: "05:00" });
    await render();
    const continueButton = screen.getByRole("button", { name: "Check the times" });
    await fireEvent.changeText(field("Isha"), "8:15");
    await fireEvent.press(continueButton);
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ fajr: "05:00", isha: "8:15", asr: "" }),
    );
  });

  it("blocks a time that isn't a time", async () => {
    const { onDone, render } = setup({ fajr: "05:00" });
    await render();
    await fireEvent.changeText(field("Asr"), "5:7");
    expect(screen.getByText("1 time isn't in HH:MM format yet.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Check the times" }));
    expect(onDone).not.toHaveBeenCalled();
  });

  it("can't continue with nothing marked or typed", async () => {
    const { onDone, onCancel, render } = setup();
    await render();
    await fireEvent.press(screen.getByRole("button", { name: "Check the times" }));
    expect(onDone).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("switches the Salah being marked", async () => {
    await setup().render();
    await fireEvent.press(screen.getByRole("button", { name: "Mark Maghrib" }));
    expect(screen.getByText("Drag a box around the time for Maghrib")).toBeTruthy();
  });

  it("stops the area reader when it closes", async () => {
    const view = await setup().render();
    view.unmount();
    expect(ocrModule.releaseRegionReader).toHaveBeenCalled();
  });
});

/** The transparent responder layer over the photo. */
function dragHost() {
  const [area] = screen.container.queryAll(
    (node) => node.props.accessibilityHint === "Drag on the photo to mark a time",
  );
  if (!area) throw new Error("no drag area");
  return area;
}

describe("TimetableMarkTimes (drawing boxes)", () => {
  type Config = Parameters<typeof PanResponder.create>[0];
  let config: Config;

  const readMock = () => jest.requireMock("@/lib/timetable-ocr").readMarkedTime as jest.Mock;
  const touch = (x: number, y: number) =>
    ({ nativeEvent: { locationX: x, locationY: y } }) as unknown as GestureResponderEvent;
  const gesture = (dx: number, dy: number) => ({ dx, dy }) as PanResponderGestureState;
  /** Overlays on the photo: the live (dashed) drag box, or the saved boxes. */
  const overlays = (kind: "drag" | "saved") =>
    screen.container.queryAll((node) => {
      if (node.type !== "View" || node.props.pointerEvents !== "none") return false;
      const style = flattenStyle(node.props.style);
      return (
        style.position === "absolute" && (style.borderStyle === "dashed") === (kind === "drag")
      );
    });
  const zoomPreviews = () =>
    screen.container.queryAll(
      (node) => node.type === "Image" && node.props.resizeMode === "stretch",
    );

  /** Gives the photo box a 400-wide layout (a 400×800 photo is then drawn 520 high). */
  async function layoutPhoto() {
    await fireEvent(parentOf(dragHost()), "layout", {
      nativeEvent: { layout: { width: 400, height: 520 } },
    });
  }

  /** A full drag from (x, y) by (dx, dy) on the photo. */
  async function drag(x: number, y: number, dx: number, dy: number) {
    await act(async () => {
      config.onPanResponderGrant?.(touch(x, y), gesture(0, 0));
    });
    await act(async () => {
      config.onPanResponderMove?.(touch(x + dx, y + dy), gesture(dx, dy));
    });
    await act(async () => {
      config.onPanResponderRelease?.(touch(x + dx, y + dy), gesture(dx, dy));
    });
  }

  beforeEach(() => {
    readMock().mockReset();
    const create = PanResponder.create.bind(PanResponder);
    jest.spyOn(PanResponder, "create").mockImplementation((c) => {
      config = c;
      return create(c);
    });
  });

  it("claims the touch and keeps it while drawing", async () => {
    await setup().render();
    expect(config.onStartShouldSetPanResponder?.(touch(0, 0), gesture(0, 0))).toBe(true);
    expect(config.onMoveShouldSetPanResponder?.(touch(0, 0), gesture(0, 0))).toBe(true);
    expect(config.onPanResponderTerminationRequest?.(touch(0, 0), gesture(0, 0))).toBe(false);
  });

  it("reads the boxed area, fills the field and moves to the next unmarked Salah", async () => {
    const read = deferred<string | null>();
    readMock().mockReturnValueOnce(read.promise);
    const { onDone, render } = setup({ dhuhr: "13:30" });
    await render();
    await layoutPhoto();
    await act(async () => {
      config.onPanResponderGrant?.(touch(100, 100), gesture(0, 0));
    });
    await act(async () => {
      config.onPanResponderMove?.(touch(60, 140), gesture(-40, 40));
    });
    expect(flattenStyle(overlays("drag")[0]?.props.style)).toMatchObject({
      left: 60,
      top: 100,
      width: 40,
      height: 40,
    });
    await act(async () => {
      config.onPanResponderRelease?.(touch(60, 140), gesture(-40, 40));
    });
    expect(overlays("drag")).toHaveLength(0);
    const [uri, ocr, rect] = lastCallArgs(readMock());
    expect(uri).toBe("file:///board.jpg");
    expect(ocr).toBeNull();
    expect(rect.w).toBeGreaterThan(0);
    // While reading: a status, a spinner, and Continue is held back.
    expect(screen.getByText("Reading…")).toBeTruthy();
    expect(queryHostsByType("ActivityIndicator")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Check the times" }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    // The box stays on the photo, with a zoomed preview beside the field.
    expect(overlays("saved")).toHaveLength(1);
    expect(zoomPreviews()).toHaveLength(1);
    const selectedColor = flattenStyle(overlays("saved")[0]?.props.style).borderColor;
    await act(async () => read.resolve("05:15"));
    expect(screen.getByDisplayValue("05:15")).toBeTruthy();
    expect(screen.queryByText("Reading…")).toBeNull();
    // Dhuhr is already filled → jumps to Asr, and Fajr's box is no longer the selected one.
    expect(screen.getByText("Drag a box around the time for Asr")).toBeTruthy();
    expect(flattenStyle(overlays("saved")[0]?.props.style).borderColor).not.toBe(selectedColor);
    await fireEvent.press(screen.getByRole("button", { name: "Check the times" }));
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ fajr: "05:15", dhuhr: "13:30" }));
  });

  it("stays on the Salah when every other field is already filled", async () => {
    readMock().mockResolvedValueOnce("21:00");
    await setup({
      fajr: "05:00",
      dhuhr: "13:00",
      asr: "16:00",
      maghrib: "18:00",
      jumuah: "13:15",
    }).render();
    expect(screen.getByText("Drag a box around the time for Isha")).toBeTruthy();
    await layoutPhoto();
    await drag(100, 100, 60, 40);
    expect(screen.getByDisplayValue("21:00")).toBeTruthy();
    expect(screen.getByText("Drag a box around the time for Isha")).toBeTruthy();
  });

  it("says when nothing could be read, and clears that once the user types", async () => {
    readMock().mockResolvedValueOnce(null);
    await setup().render();
    await layoutPhoto();
    await drag(100, 100, 60, 40);
    const notFound = "Couldn't read a time there. Type it, or draw the box again.";
    expect(screen.getByText(notFound)).toBeTruthy();
    // Typing another Salah leaves the warning; typing this one clears it.
    await fireEvent.changeText(field("Dhuhr"), "13:00");
    expect(screen.getByText(notFound)).toBeTruthy();
    await fireEvent.changeText(field("Fajr"), "5:00");
    expect(screen.queryByText(notFound)).toBeNull();
  });

  it("keeps a newer read's status when an older read finishes first", async () => {
    const first = deferred<string | null>();
    const second = deferred<string | null>();
    readMock().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await setup().render();
    await layoutPhoto();
    await drag(100, 100, 60, 40);
    await fireEvent.press(screen.getByRole("button", { name: "Mark Asr" }));
    await drag(100, 200, 60, 40);
    await act(async () => first.resolve("05:00"));
    expect(screen.getByText("Reading…")).toBeTruthy();
    await act(async () => second.resolve("16:10"));
    expect(screen.queryByText("Reading…")).toBeNull();
    expect(screen.getByDisplayValue("16:10")).toBeTruthy();
  });

  it("ignores a stray tap too small to be a box", async () => {
    await setup().render();
    await layoutPhoto();
    await drag(100, 100, 1, 1);
    expect(readMock()).not.toHaveBeenCalled();
  });

  it("ignores moves and releases without a grant, and clears the box when cancelled", async () => {
    await setup().render();
    await layoutPhoto();
    await act(async () => {
      config.onPanResponderMove?.(touch(10, 10), gesture(50, 50));
      config.onPanResponderRelease?.(touch(10, 10), gesture(50, 50));
    });
    expect(overlays("drag")).toHaveLength(0);
    expect(readMock()).not.toHaveBeenCalled();
    await act(async () => {
      config.onPanResponderGrant?.(touch(100, 100), gesture(0, 0));
    });
    await act(async () => {
      config.onPanResponderMove?.(touch(150, 150), gesture(50, 50));
    });
    expect(overlays("drag")).toHaveLength(1);
    await act(async () => {
      config.onPanResponderTerminate?.(touch(150, 150), gesture(50, 50));
    });
    expect(overlays("drag")).toHaveLength(0);
  });

  it("can't read areas before the photo has a layout", async () => {
    await setup().render();
    await drag(100, 100, 60, 40);
    expect(readMock()).not.toHaveBeenCalled();
  });

  it("skips the zoomed preview when the photo size can't be read", async () => {
    jest.spyOn(Image, "getSize").mockImplementation((_uri, _ok, fail) => fail?.(new Error("x")));
    readMock().mockResolvedValueOnce("05:00");
    await setup().render();
    await layoutPhoto();
    await drag(100, 100, 60, 40);
    expect(screen.getByDisplayValue("05:00")).toBeTruthy();
    expect(overlays("saved")).toHaveLength(1);
    expect(zoomPreviews()).toHaveLength(0);
  });

  it("ignores a photo size that arrives after closing", async () => {
    let done: ((width: number, height: number) => void) | undefined;
    let failed: ((error: unknown) => void) | undefined;
    jest.spyOn(Image, "getSize").mockImplementation((_uri, ok, fail) => {
      done = ok;
      failed = fail;
    });
    const view = await setup().render();
    view.unmount();
    expect(() => done?.(400, 800)).not.toThrow();
    expect(() => failed?.(new Error("late"))).not.toThrow();
  });

  it("selects a Salah from its chip or by focusing its field", async () => {
    await setup().render();
    await fireEvent.press(screen.getByRole("radio", { name: "Isha" }));
    expect(screen.getByText("Drag a box around the time for Isha")).toBeTruthy();
    await fireEvent(field("Asr"), "focus");
    expect(screen.getByText("Drag a box around the time for Asr")).toBeTruthy();
  });

  it("treats an empty pre-read as unmarked", async () => {
    await setup({
      fajr: "05:00",
      dhuhr: "13:00",
      asr: "16:00",
      maghrib: "18:00",
      isha: "20:00",
      jumuah: undefined,
    }).render();
    expect(screen.getByText(/^Drag a box around the time for Jumu/)).toBeTruthy();
    expect(screen.getByText("Not marked yet")).toBeTruthy();
  });

  it("starts at Fajr when every slot is pre-filled", async () => {
    await setup({
      fajr: "05:00",
      dhuhr: "13:00",
      asr: "16:00",
      maghrib: "18:00",
      isha: "20:00",
      jumuah: "13:15",
    }).render();
    expect(screen.getByText("Drag a box around the time for Fajr")).toBeTruthy();
    expect(screen.queryByText("Not marked yet")).toBeNull();
  });
});

describe("TimetableMarkTimes on web", () => {
  usePlatform({ OS: "web" });

  it("stops a drag on the photo from scrolling the page", async () => {
    await setup().render();
    const area = dragHost();
    expect(flattenStyle(area.props.style)).toMatchObject({ touchAction: "none" });
  });
});
