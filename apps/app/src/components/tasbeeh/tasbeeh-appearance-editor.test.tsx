import type { TasbeehAppearance } from "@munib-tracker/shared/types";
import { act, fireEvent, screen, within } from "@testing-library/react-native";

import { TasbeehAppearanceEditor } from "@/components/tasbeeh/tasbeeh-appearance-editor";
import { TvLayout } from "@/constants/tv-layout";
import * as haptics from "@/lib/haptics";
import { DEFAULT_TASBEEH_APPEARANCE } from "@/lib/tasbeeh/designs";
import { previewTasbeehSound } from "@/lib/tasbeeh/sound";
import { preferencesStore } from "@/stores/preferences-store";
import { defined } from "@/test-support/assert";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { setPlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);
jest.mock("@/lib/tasbeeh/sound", () => ({
  ...jest.requireActual("@/lib/tasbeeh/sound"),
  previewTasbeehSound: jest.fn(async () => {}),
}));
// The faces have their own suites: here a face only has to say what it draws.
jest.mock("@/components/tasbeeh/faces/tasbeeh-face", () => {
  const { Text } = require("react-native");
  return {
    TasbeehFace: ({
      count,
      appearance,
      preview,
    }: {
      count: number;
      appearance: { design: string };
      preview?: boolean;
    }) => <Text>{`face ${appearance.design} ${count}${preview ? " preview" : ""}`}</Text>,
  };
});

async function seed(patch: Partial<TasbeehAppearance> | undefined) {
  const value = patch ? { ...DEFAULT_TASBEEH_APPEARANCE, ...patch } : undefined;
  await setPreferences({ tasbeehAppearance: value });
  await act(async () => {
    await preferencesStore.getState().update({ tasbeehAppearance: value });
  });
}

async function renderEditor(
  patch: Partial<TasbeehAppearance> = { design: "ring" },
  focusSelected?: boolean,
) {
  await seed(patch);
  const view = await renderWithTheme(
    focusSelected === undefined ? (
      <TasbeehAppearanceEditor />
    ) : (
      <TasbeehAppearanceEditor focusSelected={focusSelected} />
    ),
  );
  await act(async () => {});
  return view;
}

const stagePreview = () => screen.getByRole("button", { name: "Tap the preview to try it" });
const stageFace = () => within(stagePreview()).getByText(/^face /).props.children as string;
const stageCount = () => stagePreview().props.accessibilityValue.now as number;
const storedAppearance = () => preferencesStore.getState().prefs.tasbeehAppearance;

/** Calls the editor with no argument at all, so its whole-props default applies. */
function NoPropsHost() {
  return TasbeehAppearanceEditor();
}

let restorePlatform: (() => void) | null = null;

afterEach(async () => {
  restorePlatform?.();
  restorePlatform = null;
  resetMockWindowSize();
  jest.mocked(haptics.triggerHaptic).mockClear();
  jest.mocked(previewTasbeehSound).mockClear();
  jest.restoreAllMocks();
  await seed(undefined);
  await resetPreferences();
});

describe("TasbeehAppearanceEditor", () => {
  it("renders when used without props (style sheet default)", async () => {
    await seed({ design: "ring" });
    await renderWithTheme(<NoPropsHost />);
    expect(screen.getByRole("button", { name: "Ring" }).props.accessibilityState).toEqual({
      selected: true,
    });
  });

  describe("demo stage", () => {
    it("counts up to the target with a completion cue, then starts over silently", async () => {
      await renderEditor({ design: "ring" });
      expect(stageCount()).toBe(7);
      for (let i = 0; i < 25; i++) await fireEvent.press(stagePreview());
      expect(stageCount()).toBe(32);
      jest.mocked(haptics.triggerHaptic).mockClear();
      await fireEvent.press(stagePreview());
      expect(stageCount()).toBe(33);
      expect(haptics.triggerHaptic).toHaveBeenCalledWith("success");
      jest.mocked(haptics.triggerHaptic).mockClear();
      await fireEvent.press(stagePreview());
      expect(stageCount()).toBe(0);
      expect(haptics.triggerHaptic).not.toHaveBeenCalled();
    }, 60_000);

    it("previews a design while it is hovered and returns to the chosen one", async () => {
      await renderEditor({ design: "ring" });
      expect(stageFace()).toBe("face ring 7 preview");
      const clicker = screen.getByRole("button", { name: "Digital clicker" });
      await fireEvent(clicker, "hoverIn");
      expect(stageFace()).toBe("face clicker 7 preview");
      await fireEvent(clicker, "hoverOut");
      expect(stageFace()).toBe("face ring 7 preview");
    });
  });

  describe("design cards", () => {
    it("lays the cards out as a swipeable strip on a phone-width window", async () => {
      setMockWindowSize(390);
      await renderEditor({ design: "ring" });
      const ring = screen.getByRole("button", { name: "Ring" });
      expect(queryHostsByType("RCTScrollView")).toHaveLength(1);
      // Not inside a sized grid cell.
      expect(ring.parent?.props.style).toBeUndefined();
    });

    it("wraps the cards into a grid on a wide window, sized once it is measured", async () => {
      setMockWindowSize(1024);
      await renderEditor({ design: "ring" });
      expect(queryHostsByType("RCTScrollView")).toHaveLength(0);
      const cell = () => {
        let node = screen.getByRole("button", { name: "Ring" });
        while (node.parent && node.parent.props.onLayout === undefined) node = node.parent;
        return node;
      };
      const grid = cell().parent;
      expect(grid?.props.onLayout).toEqual(expect.any(Function));
      expect(cell().props.style).toBeUndefined();
      await fireEvent(defined(grid, "design grid"), "layout", {
        nativeEvent: { layout: { width: 540 } },
      });
      expect(flattenStyle(cell().props.style).width).toBeGreaterThanOrEqual(120);
    });

    it("selects a design on press", async () => {
      await renderEditor({ design: "ring" });
      await fireEvent.press(screen.getByRole("button", { name: "Night sky" }));
      await act(async () => {});
      expect(storedAppearance()?.design).toBe("stars");
    });
  });

  describe("chips", () => {
    it("shows the clicker backlight and ignores a press on the selected option", async () => {
      await renderEditor({ design: "clicker" });
      expect(screen.getByText("Display")).toBeTruthy();
      const selected = screen
        .getAllByRole("radio")
        .find((node) => node.props.accessibilityState?.selected);
      const before = storedAppearance();
      await fireEvent.press(defined(selected, "selected backlight"));
      await act(async () => {});
      expect(storedAppearance()).toEqual(before);
      await fireEvent.press(screen.getByRole("radio", { name: "Mono" }));
      await act(async () => {});
      expect(screen.getByRole("radio", { name: "Mono" }).props.accessibilityState).toEqual({
        selected: true,
        checked: true,
      });
    });
  });

  describe("sound", () => {
    it("changes the volume and plays a test click", async () => {
      await renderEditor({
        design: "ring",
        sound: { enabled: true, pack: "auto", volume: 0.6 },
      });
      expect(screen.getByText("60%")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Increase Volume" }));
      await act(async () => {});
      expect(storedAppearance()?.sound.volume).toBeCloseTo(0.7);
      await fireEvent.press(screen.getByRole("button", { name: "Test" }));
      expect(previewTasbeehSound).toHaveBeenCalledTimes(1);
      expect(jest.mocked(previewTasbeehSound).mock.calls[0]?.[1]).toBeCloseTo(0.7);
    });
  });

  describe("haptics", () => {
    it("explains that haptics are off globally", async () => {
      jest.spyOn(haptics, "isHapticsEnabled").mockReturnValue(false);
      await renderEditor({ design: "ring" });
      expect(screen.getByText("Haptic feedback is turned off in Settings.")).toBeTruthy();
    });

    it("says nothing extra while haptics are on", async () => {
      jest.spyOn(haptics, "isHapticsEnabled").mockReturnValue(true);
      await renderEditor({ design: "ring" });
      expect(screen.getByRole("radio", { name: "Subtle" })).toBeTruthy();
      expect(screen.queryByText("Haptic feedback is turned off in Settings.")).toBeNull();
    });
  });

  describe("on TV", () => {
    beforeEach(() => {
      restorePlatform = setPlatform({ isTV: true });
    });

    it("gives the selected card the initial focus when asked, in a D-pad strip", async () => {
      await renderEditor({ design: "misbaha" }, true);
      const misbaha = screen.getByRole("button", { name: "Sliding beads" });
      expect(misbaha.props.hasTVPreferredFocus).toBe(true);
      expect(
        screen.getByRole("button", { name: "Ring" }).props.hasTVPreferredFocus,
      ).toBeUndefined();
      expect(queryHostsByType("RCTScrollView")).toHaveLength(1);
      // TV and web have no haptics section.
      expect(screen.queryByText("Haptics")).toBeNull();
      // Cards, the bead disclosure and its chips are TV-sized.
      expect(flattenStyle(misbaha.props.style).minHeight).toBe(TvLayout.minFocusTarget * 2);
      expect(
        flattenStyle(screen.getByRole("button", { name: "Customize beads" }).props.style).minHeight,
      ).toBe(TvLayout.chipMinHeight);
      expect(
        flattenStyle(screen.getByRole("radio", { name: "Onyx night" }).props.style).minHeight,
      ).toBe(TvLayout.chipMinHeight);
    });

    it("leaves focus alone inline in Settings", async () => {
      await renderEditor({ design: "misbaha" }, false);
      expect(
        screen.getByRole("button", { name: "Sliding beads" }).props.hasTVPreferredFocus,
      ).toBeUndefined();
    });
  });
});
