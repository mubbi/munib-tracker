import { fireEvent, screen } from "@testing-library/react-native";

import { VoiceStepPanel, VoiceStepToggle } from "@/components/tasbeeh/voice/voice-step-panel";
import { NO_VOICE, type VoiceTasbeeh } from "@/hooks/use-voice-tasbeeh";
import type { VoiceSteps } from "@/hooks/use-voice-tasbeeh-steps";
import type { VoiceZikr } from "@/lib/tasbeeh-voice/voice-zikr";
import { setPlatform } from "@/test-support/platform";
import { parentOf } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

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

beforeEach(() => {
  mockDark = false;
});

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

// The first-use sheet has its own suite: here it only has to open and close.
jest.mock("@/components/tasbeeh/voice/voice-tasbeeh-sheet", () => {
  const { Pressable, Text } = require("react-native");
  return {
    VoiceTasbeehSheet: ({
      visible,
      onClose,
      choosable,
      zikr,
    }: {
      visible: boolean;
      onClose: () => void;
      choosable: boolean;
      zikr: { label: string | null } | null;
    }) =>
      visible ? (
        <Pressable accessibilityRole="button" accessibilityLabel="close-sheet" onPress={onClose}>
          <Text>{`sheet ${zikr?.label ?? "none"} choosable=${String(choosable)}`}</Text>
        </Pressable>
      ) : null,
  };
});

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
    zikr: SUBHANALLAH,
    finishTeaching: jest.fn(async () => "started" as const),
    cancelTeaching: jest.fn(),
    dismissReteach: jest.fn(),
    ...overrides,
  };
}

function steps(overrides: Partial<VoiceSteps> = {}): VoiceSteps {
  return {
    voice: voice(),
    offered: true,
    eligible: true,
    on: false,
    needsChoice: false,
    atLimit: false,
    stopNotice: null,
    sheetOpen: false,
    toggle: jest.fn(),
    teach: jest.fn(),
    skipTeaching: jest.fn(),
    closeSheet: jest.fn(),
    ...overrides,
  };
}

async function renderPanel(s: VoiceSteps, label: string | null = "SubhanAllah", hasNext?: boolean) {
  await renderWithTheme(<VoiceStepPanel steps={s} label={label} hasNext={hasNext} />);
  return s;
}

describe("VoiceStepToggle", () => {
  it("starts hands-free when off", async () => {
    const s = steps();
    await renderWithTheme(<VoiceStepToggle steps={s} />);
    expect(screen.getByText("Hands-free")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Start hands-free counting" }));
    expect(s.toggle).toHaveBeenCalledTimes(1);
  });

  it("stops hands-free when on", async () => {
    await renderWithTheme(<VoiceStepToggle steps={steps({ on: true })} />);
    expect(screen.getByText("Stop")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop hands-free counting" })).toBeTruthy();
  });

  it("is hidden where the platform cannot listen", async () => {
    await renderWithTheme(<VoiceStepToggle steps={steps({ offered: false })} />);
    expect(screen.queryByText("Hands-free")).toBeNull();
  });

  it("is hidden on TV", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderWithTheme(<VoiceStepToggle steps={steps()} />);
      expect(screen.queryByText("Hands-free")).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("VoiceStepPanel", () => {
  it("renders nothing where hands-free is not offered", async () => {
    await renderPanel(steps({ offered: false, sheetOpen: true }));
    expect(screen.queryByText(/sheet/)).toBeNull();
  });

  it("renders nothing on TV", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderPanel(steps({ on: true, eligible: false, sheetOpen: true }));
      expect(screen.queryByText(/Tap to count this one/)).toBeNull();
      expect(screen.queryByText(/sheet/)).toBeNull();
    } finally {
      restore();
    }
  });

  it("shows only the closed sheet while hands-free is off", async () => {
    await renderPanel(steps());
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/Hands-free/)).toBeNull();
  });

  it("opens the fixed-zikr first-use sheet and closes it", async () => {
    const s = await renderPanel(steps({ sheetOpen: true }));
    expect(screen.getByText("sheet SubhanAllah choosable=false")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "close-sheet" }));
    expect(s.closeSheet).toHaveBeenCalledTimes(1);
  });

  it("teaches inline in the compact layout", async () => {
    const v = voice({ teach: { status: "recording", accepted: 1, target: 3, issue: null } });
    await renderPanel(steps({ voice: v, on: true }));
    expect(screen.getByText("Say SubhanAllah now")).toBeTruthy();
    expect(screen.queryByText("Pause briefly after each one.")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(v.finishTeaching).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(v.cancelTeaching).toHaveBeenCalledWith({ resume: true });
  });

  it("shows the listening status with a Teach link for an untaught Zikr", async () => {
    const s = steps({ voice: voice({ listening: true, countingMode: "pause" }), on: true });
    await renderPanel(s);
    expect(screen.getByText("Listening")).toBeTruthy();
    expect(screen.getByText(/Counts each pause/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Teach this Zikr" }));
    expect(s.teach).toHaveBeenCalledTimes(1);
  });

  it("offers Re-teach for a taught Zikr while listening", async () => {
    const s = steps({ voice: voice({ listening: true, taught: true }), on: true });
    await renderPanel(s);
    await fireEvent.press(screen.getByRole("button", { name: "Re-teach" }));
    expect(s.teach).toHaveBeenCalledTimes(1);
  });

  it("shows the nudge instead of the link after repeated corrections", async () => {
    const v = voice({ listening: true, taught: true, suggestReteach: true });
    const s = steps({ voice: v, on: true });
    await renderPanel(s);
    expect(
      screen.getByText("A few counts needed correcting. Re-teach for better accuracy?"),
    ).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Re-teach" })).toHaveLength(1);
    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    expect(v.dismissReteach).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Re-teach" }));
    expect(s.teach).toHaveBeenCalledTimes(1);
  });

  it("shows no teach link while the microphone is still getting ready", async () => {
    await renderPanel(steps({ voice: voice({ preparing: true }), on: true }));
    expect(screen.getByText("Getting ready…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Teach this Zikr" })).toBeNull();
  });

  it("asks to teach or skip an untaught Zikr", async () => {
    const s = steps({ on: true, needsChoice: true });
    await renderPanel(s);
    expect(
      screen.getByText(
        "Teach SubhanAllah so only it counts, or count every pause (less accurate).",
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Teach by saying it" }));
    expect(s.teach).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Skip — count every pause" }));
    expect(s.skipTeaching).toHaveBeenCalledTimes(1);
  });

  it("uses a stronger choice border in dark mode", async () => {
    const copy = "Teach SubhanAllah so only it counts, or count every pause (less accurate).";
    const choiceBorder = () =>
      flattenStyle(parentOf(screen.getByText(copy)).props.style).borderColor;
    const view = await renderWithTheme(
      <VoiceStepPanel steps={steps({ on: true, needsChoice: true })} label="SubhanAllah" />,
    );
    const light = choiceBorder();
    await view.unmount();
    mockDark = true;
    await renderPanel(steps({ on: true, needsChoice: true }));
    expect(choiceBorder()).toEqual(expect.any(String));
    expect(choiceBorder()).not.toBe(light);
  });

  it("asks the choice without a name when the step has none", async () => {
    // Busy but no zikr yet: falls through to the choice.
    await renderPanel(
      steps({ voice: voice({ listening: true, zikr: null }), on: true, needsChoice: true }),
      null,
    );
    expect(
      screen.getByText("Teach so only it counts, or count every pause (less accurate)."),
    ).toBeTruthy();
  });

  it("asks to tap a step that cannot be counted hands-free", async () => {
    await renderPanel(steps({ on: true, eligible: false }));
    expect(
      screen.getByText("Tap to count this one. Hands-free picks up again on the next short Zikr."),
    ).toBeTruthy();
  });

  it("announces the next Zikr when an eligible step reaches its target", async () => {
    await renderPanel(steps({ on: true, atLimit: true }));
    expect(screen.getByText("Hands-free continues with the next Zikr.")).toBeTruthy();
  });

  it.each([
    ["mid-step", { atLimit: false }, true],
    ["the last step", { atLimit: true }, false],
  ] as const)("says nothing between eligible steps (%s)", async (_case, extra, hasNext) => {
    await renderPanel(steps({ on: true, ...extra }), "SubhanAllah", hasNext);
    expect(screen.queryByText(/Hands-free continues/)).toBeNull();
    expect(screen.queryByText(/Tap to count this one/)).toBeNull();
  });

  it.each([
    ["silence", "Listening paused after a quiet spell. Tap Hands-free to continue."],
    ["background", "Listening stopped when you left the app."],
    ["interrupted", "Listening stopped because the microphone was needed elsewhere."],
    ["error", "Hands-free counting stopped. You can keep tapping."],
  ] as const)("explains why hands-free stopped (%s)", async (stopNotice, copy) => {
    await renderPanel(steps({ stopNotice }));
    expect(screen.getByText(copy)).toBeTruthy();
  });

  it("shows no notice for a stop without copy (target)", async () => {
    await renderPanel(steps({ stopNotice: "target" }));
    expect(screen.queryByText(/Target reached/)).toBeNull();
    expect(screen.queryByText(/Listening/)).toBeNull();
  });
});
