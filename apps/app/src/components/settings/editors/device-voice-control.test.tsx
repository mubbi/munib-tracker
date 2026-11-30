import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import i18n from "@/i18n";
import en from "@/i18n/en.json";
import * as registry from "@/lib/settings/registry";
import { setTtsVoice } from "@/lib/settings/tts-voice";
import { speak, stopTts } from "@/lib/tts";
import { lastCallArgs } from "@/test-support/mock-calls";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { DeviceVoiceControl } from "./device-voice-control";

jest.mock("@/lib/tts", () => ({
  speak: jest.fn(async () => undefined),
  stopTts: jest.fn(async () => undefined),
}));

const mockVoices: Record<string, string> = {};
jest.mock("@/lib/settings/tts-voice", () => ({
  useTtsVoices: () => mockVoices,
  setTtsVoice: jest.fn(async () => undefined),
}));

const mockSheet = jest.fn();
jest.mock("@/components/tts-voice-sheet", () => {
  const { Text } = require("react-native");
  return {
    TtsVoiceSheet: (props: { lang: string }) => {
      mockSheet(props);
      return <Text>{`voice-sheet:${props.lang}`}</Text>;
    },
  };
});

const ID = "audio.deviceVoice";
const realGetSetting = registry.getSetting;
type SpeakOptions = Parameters<typeof speak>[1];

/** The theme provider hydrates prefs on mount — seed the languages after it. */
async function renderControl(translationLocale = "ur", locale = "en") {
  await renderWithTheme(<DeviceVoiceControl settingId={ID} />);
  await setPreferences({ translationLocale, locale } as never);
}

const LANGUAGE_NAMES: Record<string, string> = { ur: "اردو", en: "English" };
/** A language's play / stop button, found by its hint (the label flips while playing). */
const playButton = (code: string) =>
  screen.getByHintText(
    en.settingsStep4.voice.testA11y.replace("{{language}}", LANGUAGE_NAMES[code]),
  );

beforeEach(async () => {
  await AsyncStorage.clear();
  for (const key of Object.keys(mockVoices)) delete mockVoices[key];
  jest.mocked(speak).mockClear();
  jest.mocked(stopTts).mockClear();
  jest.mocked(setTtsVoice).mockClear();
  mockSheet.mockClear();
});

afterEach(async () => {
  jest.restoreAllMocks();
  await resetPreferences();
});

describe("DeviceVoiceControl", () => {
  it("lists one row per reading language with its voice state", async () => {
    mockVoices.ur = "ur-voice";
    await renderControl();

    expect(screen.getByText(en.settingsPanel.deviceVoice)).toBeTruthy();
    expect(screen.getByText(en.settingsPanel.deviceVoiceSub)).toBeTruthy();
    expect(screen.getByTestId("this-device-badge")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: `اردو, ${en.settingsPanel.voiceChosen}` }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: `English, ${en.settingsPanel.voiceDefaultShort}` }),
    ).toBeTruthy();
  });

  it("shows a single row when the UI and translation languages match, named by code if unknown", async () => {
    await renderControl("zz", "zz");

    expect(screen.getAllByLabelText(en.settingsStep4.voice.test)).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: `zz, ${en.settingsPanel.voiceDefaultShort}` }),
    ).toBeTruthy();
  });

  it("omits the subtitle when the setting has none", async () => {
    jest.spyOn(registry, "getSetting").mockImplementation((id) => {
      const def = realGetSetting(id);
      return id === ID && def ? { ...def, subtitleKey: undefined } : def;
    });
    await renderControl();

    expect(screen.queryByText(en.settingsPanel.deviceVoiceSub)).toBeNull();
  });

  it("plays a sample in that language with the chosen voice, then resets when it finishes", async () => {
    mockVoices.ur = "ur-voice";
    await renderControl();

    await fireEvent.press(playButton("ur"));

    const [text, options] = lastCallArgs(jest.mocked(speak));
    expect(text).toBe(i18n.t("settingsStep4.voice.sample", { lng: "ur" }));
    expect(options).toEqual(expect.objectContaining({ lang: "ur", voice: "ur-voice" }));
    expect(screen.getByLabelText(en.settingsStep4.voice.stop).props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );

    await act(async () => (options as SpeakOptions).onDone?.());
    expect(screen.queryByLabelText(en.settingsStep4.voice.stop)).toBeNull();
  });

  it("stops the sample when its button is pressed again", async () => {
    await renderControl();
    await fireEvent.press(playButton("ur"));

    await fireEvent.press(screen.getByLabelText(en.settingsStep4.voice.stop));

    expect(stopTts).toHaveBeenCalled();
    expect(screen.getAllByLabelText(en.settingsStep4.voice.test)).toHaveLength(2);
  });

  it("an error or a stale callback from another language leaves the current sample alone", async () => {
    await renderControl();
    await fireEvent.press(playButton("ur"));
    const urOptions = lastCallArgs(jest.mocked(speak))[1] as SpeakOptions;

    await fireEvent.press(playButton("en"));
    const enOptions = lastCallArgs(jest.mocked(speak))[1] as SpeakOptions;
    expect(enOptions.lang).toBe("en");

    // The Urdu sample finishing late must not clear the English one.
    await act(async () => urOptions.onError?.(new Error("late") as never));
    expect(screen.getByLabelText(en.settingsStep4.voice.stop)).toBeTruthy();
    await act(async () => urOptions.onDone?.());
    expect(screen.getByLabelText(en.settingsStep4.voice.stop)).toBeTruthy();

    await act(async () => enOptions.onError?.(new Error("tts") as never));
    expect(screen.queryByLabelText(en.settingsStep4.voice.stop)).toBeNull();
  });

  it("opens the voice sheet for a language, saves a voice and closes", async () => {
    mockVoices.ur = "ur-voice";
    await renderControl();

    await fireEvent.press(
      screen.getByRole("button", { name: `اردو, ${en.settingsPanel.voiceChosen}` }),
    );

    expect(screen.getByText("voice-sheet:ur")).toBeTruthy();
    const props = mockSheet.mock.lastCall?.[0];
    expect(props).toEqual(expect.objectContaining({ visible: true, selectedVoiceId: "ur-voice" }));

    await act(async () => props.onSelectVoice("ur-other"));
    expect(setTtsVoice).toHaveBeenCalledWith("ur", "ur-other");

    await act(async () => props.onClose());
    expect(screen.queryByText("voice-sheet:ur")).toBeNull();
  });

  it("stops any sample when it unmounts", async () => {
    await renderControl();
    await screen.unmount();
    expect(stopTts).toHaveBeenCalled();
  });
});
