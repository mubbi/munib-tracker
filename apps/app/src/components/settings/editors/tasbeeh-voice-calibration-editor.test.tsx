import { act, fireEvent, screen } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { renderWithTheme } from "@/test-support/render";

import { TasbeehVoiceCalibrationEditor } from "./tasbeeh-voice-calibration-editor";

const mockEnsureLoaded = jest.fn();
jest.mock("@/stores/tasbeeh-voice-calibration-store", () => ({
  useEnsureTasbeehVoiceCalibrationLoaded: () => mockEnsureLoaded(),
}));

const mockPanel = jest.fn();
jest.mock("@/components/tasbeeh/voice/voice-calibration-panel", () => {
  const { Text } = require("react-native");
  return {
    VoiceCalibrationPanel: (props: { phrase: string; onDone: () => void }) => {
      mockPanel(props);
      return <Text>{`panel:${props.phrase}`}</Text>;
    },
  };
});

const radio = (key: keyof typeof en.tasbeehVoice.phrase) =>
  screen.getByRole("radio", { name: en.tasbeehVoice.phrase[key] });

beforeEach(() => {
  mockEnsureLoaded.mockClear();
  mockPanel.mockClear();
});

describe("TasbeehVoiceCalibrationEditor", () => {
  it("loads the saved calibrations and preselects SubhanAllah", async () => {
    await renderWithTheme(<TasbeehVoiceCalibrationEditor />);

    expect(mockEnsureLoaded).toHaveBeenCalled();
    expect(screen.getByText(en.tasbeehVoice.sheet.choosePhrase)).toBeTruthy();
    expect(radio("subhanallah").props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true, disabled: false }),
    );
    expect(radio("alhamdulillah").props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false }),
    );
    expect(mockPanel).not.toHaveBeenCalled();
  });

  it("calibrates the chosen phrase, locks the chips while listening, and closes on done", async () => {
    await renderWithTheme(<TasbeehVoiceCalibrationEditor />);

    await fireEvent.press(radio("alhamdulillah"));
    expect(radio("alhamdulillah").props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
    await fireEvent.press(screen.getByRole("button", { name: en.tasbeehVoice.calibrate.title }));

    expect(await screen.findByText("panel:alhamdulillah")).toBeTruthy();
    expect(screen.queryByRole("button", { name: en.tasbeehVoice.calibrate.title })).toBeNull();
    expect(radio("subhanallah").props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );

    await act(async () => mockPanel.mock.lastCall?.[0].onDone());

    expect(screen.queryByText("panel:alhamdulillah")).toBeNull();
    expect(screen.getByRole("button", { name: en.tasbeehVoice.calibrate.title })).toBeTruthy();
  });
});
