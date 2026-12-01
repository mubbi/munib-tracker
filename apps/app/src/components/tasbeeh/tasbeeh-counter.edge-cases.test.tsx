import type { TasbeehAppearance } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { TasbeehCounter } from "@/components/tasbeeh/tasbeeh-counter";
import { NO_VOICE, type VoiceTasbeeh } from "@/hooks/use-voice-tasbeeh";
import { useHingePosture } from "@/lib/platform/hinge";
import { DEFAULT_TASBEEH_APPEARANCE } from "@/lib/tasbeeh/designs";
import type { VoiceZikr } from "@/lib/tasbeeh-voice/voice-zikr";
import { preferencesStore } from "@/stores/preferences-store";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { setPlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock(
  "@/hooks/use-web-key-handler",
  () => require("@/test-support/mocks/web-key-handler").webKeyHandlerMock,
);
jest.mock("@/lib/platform/hinge", () => ({ useHingePosture: jest.fn(() => null) }));
jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);

let mockDark = false;
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const real = actual.useThemeTokens();
      return mockDark ? { ...real, tokens: { ...real.tokens, isDark: true } } : real;
    },
  };
});

let mockVoice: VoiceTasbeeh;
let mockVoiceZikr: VoiceZikr | null = null;
jest.mock("@/hooks/use-voice-tasbeeh", () => {
  const actual = jest.requireActual("@/hooks/use-voice-tasbeeh");
  return {
    ...actual,
    useVoiceTasbeeh: (options: { zikr: VoiceZikr | null }) => {
      mockVoiceZikr = options.zikr;
      return mockVoice;
    },
  };
});

// The sheets have their own suites: here they only have to open, report and close.
jest.mock("@/components/tasbeeh/tasbeeh-style-sheet", () => {
  const { Pressable, Text } = require("react-native");
  return {
    TasbeehStyleSheet: ({ visible, onClose }: { visible: boolean; onClose: () => void }) =>
      visible ? (
        <Pressable accessibilityRole="button" accessibilityLabel="close-style" onPress={onClose}>
          <Text>style sheet</Text>
        </Pressable>
      ) : null,
  };
});
jest.mock("@/components/tasbeeh/voice/voice-tasbeeh-sheet", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    VoiceTasbeehSheet: ({
      visible,
      onClose,
      onChooseZikr,
      choosable,
    }: {
      visible: boolean;
      onClose: () => void;
      onChooseZikr: (zikr: unknown) => void;
      choosable: boolean;
    }) =>
      visible ? (
        <View>
          <Text>{`voice sheet choosable=${String(choosable)}`}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="choose-subhanallah"
            onPress={() =>
              onChooseZikr({
                key: "zikr:after_prayer-tasbih",
                label: "SubhanAllah",
                entry: null,
                phrase: "subhanallah",
              })
            }
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="close-voice"
            onPress={onClose}
          />
        </View>
      ) : null,
  };
});

type Props = Parameters<typeof TasbeehCounter>[0];

const SUBHANALLAH: VoiceZikr = {
  key: "zikr:after_prayer-tasbih",
  label: "SubhanAllah",
  entry: null,
  phrase: "subhanallah",
};

function voice(overrides: Partial<VoiceTasbeeh> = {}): VoiceTasbeeh {
  return {
    ...NO_VOICE,
    platformAvailable: true,
    available: true,
    taught: true,
    start: jest.fn(async () => "started" as const),
    stop: jest.fn(),
    muteFor: jest.fn(),
    ...overrides,
  };
}

async function seed(prefs: {
  appearance?: Partial<TasbeehAppearance>;
  announcements?: "off" | "milestones" | "every";
}) {
  const tasbeehAppearance = prefs.appearance
    ? { ...DEFAULT_TASBEEH_APPEARANCE, ...prefs.appearance }
    : undefined;
  const patch = { tasbeehAppearance, tasbeehAnnouncements: prefs.announcements };
  await setPreferences(patch);
  await act(async () => {
    await preferencesStore.getState().update(patch);
  });
}

async function renderCounter(overrides: Partial<Props> = {}) {
  const props: Props = {
    count: 1,
    target: 33,
    onIncrement: jest.fn(),
    onDecrement: jest.fn(),
    onReset: jest.fn(),
    ...overrides,
  };
  const view = await renderWithTheme(<TasbeehCounter {...props} />);
  await act(async () => {});
  return { props, view };
}

const stage = () => screen.getAllByRole("button", { name: "Tasbeeh counter" })[0];

let restorePlatform: (() => void) | null = null;

beforeEach(() => {
  // The ring face counts its progress up on requestAnimationFrame (real timers);
  // reduced motion snaps it inside act so no frame lands after a test's last act.
  jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
  mockDark = false;
  mockVoice = voice();
  mockVoiceZikr = null;
});

afterEach(async () => {
  restorePlatform?.();
  restorePlatform = null;
  resetMockWindowSize();
  jest.mocked(useHingePosture).mockReturnValue(null);
  jest.restoreAllMocks();
  await seed({});
  await resetPreferences();
});

describe("TasbeehCounter edge cases", () => {
  describe("screen-reader announcements", () => {
    it("announces every count when set to Every", async () => {
      await seed({ announcements: "every" });
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
      announce.mockClear();
      await renderCounter({ count: 1 });
      await fireEvent.press(stage());
      expect(announce).toHaveBeenCalledWith("Count 2");
    });

    it("stays silent at the target when announcements are off", async () => {
      await seed({ announcements: "off" });
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
      announce.mockClear();
      const { props, view } = await renderCounter({ count: 32 });
      await act(async () => view.rerender(<TasbeehCounter {...props} count={33} />));
      expect(screen.getByText("MashaAllah — target reached")).toBeTruthy();
      expect(announce).not.toHaveBeenCalled();
    });
  });

  describe("accessibility actions", () => {
    it("counts one for the activate action", async () => {
      const { props } = await renderCounter();
      await fireEvent(stage(), "accessibilityAction", { nativeEvent: { actionName: "activate" } });
      expect(props.onIncrement).toHaveBeenCalledTimes(1);
    });

    it("ignores other actions", async () => {
      const { props } = await renderCounter();
      await fireEvent(stage(), "accessibilityAction", { nativeEvent: { actionName: "decrement" } });
      expect(props.onIncrement).not.toHaveBeenCalled();
      expect(props.onDecrement).not.toHaveBeenCalled();
    });
  });

  it("gives non-ring designs the keyboard hint on desktop web", async () => {
    restorePlatform = setPlatform({ OS: "web" });
    setMockWindowSize(1024);
    await seed({ appearance: { design: "pebbles" } });
    await renderCounter();
    expect(screen.getByText("Click the counter or press Space to count")).toBeTruthy();
  });

  it("opens and closes the Counter style sheet", async () => {
    await renderCounter();
    await fireEvent.press(screen.getByRole("button", { name: "Style" }));
    expect(screen.getByText("style sheet")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "close-style" }));
    expect(screen.queryByText("style sheet")).toBeNull();
  });

  it("draws the tabletop pad with a stronger border in dark mode", async () => {
    jest.mocked(useHingePosture).mockReturnValue("halfOpen");
    const padBorder = () =>
      flattenStyle(screen.getByRole("button", { name: "Count one" }).props.style).borderColor;
    const { view } = await renderCounter();
    const light = padBorder();
    await view.unmount();
    mockDark = true;
    await renderCounter();
    expect(padBorder()).toEqual(expect.any(String));
    expect(padBorder()).not.toBe(light);
  });

  describe("hands-free with a chosen Zikr", () => {
    it("opens the picker sheet, keeps the chosen Zikr and closes the sheet", async () => {
      await renderCounter({ voiceChoosable: true });
      expect(mockVoiceZikr).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Start hands-free counting" }));
      expect(screen.getByText("voice sheet choosable=true")).toBeTruthy();
      expect(mockVoice.start).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByRole("button", { name: "choose-subhanallah" }));
      expect(mockVoiceZikr).toEqual(SUBHANALLAH);
      await fireEvent.press(screen.getByRole("button", { name: "close-voice" }));
      expect(screen.queryByText(/voice sheet/)).toBeNull();
    });

    it("stops listening when another screen covers the counter", async () => {
      mockVoice = voice({ listening: true });
      const router = jest.requireMock("expo-router") as { useIsFocused: () => boolean };
      const original = router.useIsFocused;
      router.useIsFocused = () => false;
      try {
        await renderCounter({ voiceZikr: SUBHANALLAH });
        expect(mockVoice.stop).toHaveBeenCalledWith("left");
      } finally {
        router.useIsFocused = original;
      }
    });

    it("keeps listening while the counter's screen is focused", async () => {
      mockVoice = voice({ listening: true });
      await renderCounter({ voiceZikr: SUBHANALLAH });
      expect(mockVoice.stop).not.toHaveBeenCalled();
    });
  });
});
