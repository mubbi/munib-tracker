import { act, fireEvent, screen } from "@testing-library/react-native";

import { VoiceTasbeehSheet } from "@/components/tasbeeh/voice/voice-tasbeeh-sheet";
import { NO_VOICE, type VoiceTasbeeh } from "@/hooks/use-voice-tasbeeh";
import { SOMETHING_ELSE, type VoiceZikr } from "@/lib/tasbeeh-voice/voice-zikr";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

let mockUsesModel = false;
jest.mock("@/lib/tasbeeh-voice/mode", () => ({
  ...jest.requireActual("@/lib/tasbeeh-voice/mode"),
  usesModel: () => mockUsesModel,
}));

let mockCanOpenSettings = true;
const mockOpenAppSettings = jest.fn(async () => true);
jest.mock("@/lib/quran-companion/open-app-settings", () => ({
  canOpenAppSettings: () => mockCanOpenSettings,
  openAppSettings: () => mockOpenAppSettings(),
}));

let mockListener = { status: "idle", bytesDone: 0, bytesTotal: 0 };
const mockDownload = jest.fn(async (..._args: unknown[]) => "started");
const mockCancel = jest.fn();
jest.mock("@/stores/quran-listener-store", () => ({
  useListenerState: () => mockListener,
  quranListenerStore: {
    getState: () => ({
      download: (...args: unknown[]) => mockDownload(...args),
      cancel: () => mockCancel(),
    }),
  },
}));

jest.mock("@/stores/quran-companion-prefs-store", () => ({
  useEnsureCompanionPrefsLoaded: () => {},
  useCompanionPrefs: () => ({ wifiOnlyDownload: true }),
}));

jest.mock("@/components/tasbeeh/voice/voice-calibration-panel", () => {
  const { Pressable: MockPressable, Text: MockText } = require("react-native");
  return {
    VoiceCalibrationPanel: ({ phrase, onDone }: { phrase: string; onDone: () => void }) => (
      <MockPressable
        accessibilityRole="button"
        accessibilityLabel="calibration-done"
        onPress={onDone}
      >
        <MockText>{`calibrating ${phrase}`}</MockText>
      </MockPressable>
    ),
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
    phrase: "subhanallah",
    taught: false,
    modelStatus: "ready",
    permission: "granted",
    start: jest.fn(async () => "started" as const),
    stop: jest.fn(),
    requestPermission: jest.fn(async () => "granted" as const),
    startTeaching: jest.fn(async () => "started" as const),
    finishTeaching: jest.fn(async () => "started" as const),
    cancelTeaching: jest.fn(),
    ...overrides,
  };
}

type SheetProps = Parameters<typeof VoiceTasbeehSheet>[0];

async function renderSheet(props: Partial<SheetProps> = {}) {
  const all: SheetProps = {
    visible: true,
    onClose: jest.fn(),
    voice: voice(),
    choosable: false,
    zikr: SUBHANALLAH,
    onChooseZikr: jest.fn(),
    ...props,
  };
  const view = await renderWithTheme(<VoiceTasbeehSheet {...all} />);
  return { ...all, view };
}

const RECORDING = { status: "recording", accepted: 1, target: 3, issue: null } as const;

beforeEach(() => {
  mockUsesModel = false;
  mockCanOpenSettings = true;
  mockListener = { status: "idle", bytesDone: 0, bytesTotal: 0 };
  mockDownload.mockReset();
  mockDownload.mockResolvedValue("started");
  mockCancel.mockReset();
  mockOpenAppSettings.mockClear();
});

describe("VoiceTasbeehSheet — teaching choice", () => {
  it("offers teach, skip and close for an untaught Zikr", async () => {
    const { voice: v, onClose } = await renderSheet();
    expect(screen.getByText("Say it once so only this Zikr counts")).toBeTruthy();
    expect(screen.getByText(/Say SubhanAllah 3 times, pausing between/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Teach by saying it" }));
    expect(v.startTeaching).toHaveBeenCalledTimes(1);
    expect(v.requestPermission).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Skip — count every pause" }));
    expect(v.start).toHaveBeenCalledWith({ skipTeaching: true });
    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(v.cancelTeaching).not.toHaveBeenCalled();
  });

  it("uses the generic explanation for “Something else”", async () => {
    await renderSheet({
      zikr: SOMETHING_ELSE,
      voice: voice({ zikr: SOMETHING_ELSE, phrase: null }),
    });
    expect(screen.getByText(/Say your Zikr 3 times, pausing between/)).toBeTruthy();
  });

  it("asks for the microphone when an action needs permission", async () => {
    const v = voice({ startTeaching: jest.fn(async () => "needs-permission" as const) });
    await renderSheet({ voice: v });
    await fireEvent.press(screen.getByRole("button", { name: "Teach by saying it" }));
    expect(v.requestPermission).toHaveBeenCalledTimes(1);
  });

  it("starts counting a taught Zikr and offers re-teaching", async () => {
    const v = voice({ taught: true });
    await renderSheet({ voice: v });
    expect(screen.getByText("Taught on this device.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Start listening" }));
    expect(v.start).toHaveBeenCalledWith();
    await fireEvent.press(screen.getByRole("button", { name: "Re-teach" }));
    expect(v.startTeaching).toHaveBeenCalledTimes(1);
  });

  it("shows live teaching and closes it by resuming the previous pattern", async () => {
    const v = voice({ teach: RECORDING });
    const { onClose } = await renderSheet({ voice: v });
    expect(screen.getByText("Say SubhanAllah now")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(v.finishTeaching).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(v.cancelTeaching).toHaveBeenCalledWith({ resume: true });
    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    expect(v.cancelTeaching).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes itself once counting starts while visible", async () => {
    const props = await renderSheet();
    expect(props.onClose).not.toHaveBeenCalled();
    await act(async () =>
      props.view.rerender(<VoiceTasbeehSheet {...props} voice={voice({ listening: true })} />),
    );
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close a hidden sheet when counting starts", async () => {
    const props = await renderSheet({ visible: false });
    await act(async () =>
      props.view.rerender(<VoiceTasbeehSheet {...props} voice={voice({ listening: true })} />),
    );
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("renders no actions for a fixed counter without a Zikr", async () => {
    await renderSheet({ zikr: null, voice: voice({ zikr: null, phrase: null }) });
    expect(screen.getByText("Hands-free counting")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Teach by saying it" })).toBeNull();
  });
});

describe("VoiceTasbeehSheet — microphone", () => {
  it("asks for the microphone when it is not decided yet", async () => {
    const v = voice({ permission: "undetermined" });
    await renderSheet({ voice: v });
    expect(screen.getByText("Microphone")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Allow microphone" }));
    expect(v.requestPermission).toHaveBeenCalledTimes(1);
  });

  it("opens the app settings when the microphone is denied", async () => {
    const v = voice({ permission: "denied" });
    await renderSheet({ voice: v });
    expect(screen.getByText("Microphone access is turned off for this app.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Open settings" }));
    expect(mockOpenAppSettings).toHaveBeenCalledTimes(1);
    expect(v.requestPermission).not.toHaveBeenCalled();
  });

  it("re-requests the microphone where app settings cannot open (web)", async () => {
    mockCanOpenSettings = false;
    const v = voice({ permission: "denied" });
    await renderSheet({ voice: v });
    await fireEvent.press(screen.getByRole("button", { name: "Allow microphone" }));
    expect(v.requestPermission).toHaveBeenCalledTimes(1);
    expect(mockOpenAppSettings).not.toHaveBeenCalled();
  });
});

describe("VoiceTasbeehSheet — picker (free counter)", () => {
  it("shows the chosen Zikr, and changing it cancels any teaching", async () => {
    const v = voice({ teach: RECORDING });
    await renderSheet({ choosable: true, voice: v });
    await fireEvent.press(
      screen.getByRole("button", { name: "Counting SubhanAllah. Change the Zikr" }),
    );
    expect(v.cancelTeaching).toHaveBeenCalledWith();
    expect(screen.getByText("Which Zikr are you saying?")).toBeTruthy();
  });

  it("changes the Zikr without cancelling when nothing is being taught", async () => {
    const v = voice();
    const { onChooseZikr } = await renderSheet({ choosable: true, zikr: SOMETHING_ELSE, voice: v });
    await fireEvent.press(
      screen.getByRole("button", { name: "Counting Something else. Change the Zikr" }),
    );
    expect(v.cancelTeaching).not.toHaveBeenCalled();
    // Picking again reports the choice and closes the picker.
    await fireEvent.press(screen.getByRole("radio", { name: "Something else" }));
    expect(onChooseZikr).toHaveBeenCalledWith(SOMETHING_ELSE);
    expect(screen.queryByPlaceholderText("Search adhkar or your tasbeehs")).toBeNull();
  });

  it("re-opens on the picker when the choice is cleared", async () => {
    const props = await renderSheet({ choosable: true });
    expect(screen.queryByText("Which Zikr are you saying?")).toBeNull();
    await act(async () => props.view.rerender(<VoiceTasbeehSheet {...props} zikr={null} />));
    expect(screen.getByText("Which Zikr are you saying?")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Something else" }));
    expect(props.onChooseZikr).toHaveBeenCalledWith(SOMETHING_ELSE);
    // Only Close while picking.
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  });
});

describe("VoiceTasbeehSheet — model spotter (D24 off by default)", () => {
  beforeEach(() => {
    mockUsesModel = true;
  });

  it("says the model is installed and offers calibration", async () => {
    const v = voice({ modelStatus: "ready" });
    await renderSheet({ voice: v });
    expect(screen.getByText("The on-device listener is installed.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Calibrate for my voice" }));
    expect(screen.getByText("calibrating subhanallah")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "calibration-done" }));
    expect(screen.getByRole("button", { name: "Calibrate for my voice" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Start listening" }));
    expect(v.start).toHaveBeenCalledWith();
  });

  it("explains an unsupported device and hides the microphone section", async () => {
    await renderSheet({ voice: voice({ modelStatus: "unsupported", permission: "undetermined" }) });
    expect(screen.getByText("Hands-free counting isn't available on this device.")).toBeTruthy();
    expect(screen.queryByText("Microphone")).toBeNull();
  });

  it("shows download progress and cancels it", async () => {
    mockListener = { status: "downloading", bytesDone: 25, bytesTotal: 100 };
    await renderSheet({ voice: voice({ modelStatus: "downloading" }) });
    expect(screen.getByText("Downloading… 25%")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel download" }));
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it("downloads on Wi-Fi, then asks before using mobile data", async () => {
    mockDownload.mockResolvedValue("needs-cellular-confirm");
    await renderSheet({ voice: voice({ modelStatus: "missing" }) });
    await fireEvent.press(screen.getByRole("button", { name: /^Download \(\d+ MB\)$/ }));
    expect(mockDownload).toHaveBeenLastCalledWith(expect.anything(), {
      wifiOnly: true,
      allowCellular: false,
    });
    expect(
      await screen.findByText("You're not on Wi-Fi. Download using mobile data?"),
    ).toBeTruthy();
    mockDownload.mockResolvedValue("started");
    await fireEvent.press(screen.getByRole("button", { name: "Download anyway" }));
    expect(mockDownload).toHaveBeenLastCalledWith(expect.anything(), {
      wifiOnly: true,
      allowCellular: true,
    });
    expect(screen.queryByText("You're not on Wi-Fi. Download using mobile data?")).toBeNull();
  });

  it.each([
    ["other-engine", /Qur'an practice uses a different listener/],
    ["failed", /The download didn't finish/],
  ] as const)("explains the %s model state", async (modelStatus, copy) => {
    const v = voice({ modelStatus });
    await renderSheet({ voice: v });
    expect(screen.getByText(copy)).toBeTruthy();
    // Not ready yet: Start stays disabled.
    await fireEvent.press(screen.getByRole("button", { name: "Start listening" }));
    expect(v.start).not.toHaveBeenCalled();
  });
});
