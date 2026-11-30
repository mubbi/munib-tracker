import { fireEvent, screen } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { isPracticeAvailable } from "@/lib/quran-companion/availability";
import { canOpenAppSettings, openAppSettings } from "@/lib/quran-companion/open-app-settings";
import { renderWithTheme } from "@/test-support/render";

import { MicrophoneStatusRow, PronunciationSettingsEditor } from "./practice-editors";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/lib/quran-companion/availability", () => ({ isPracticeAvailable: jest.fn() }));
jest.mock("@/lib/quran-companion/open-app-settings", () => ({
  canOpenAppSettings: jest.fn(),
  openAppSettings: jest.fn(async () => true),
}));
jest.mock("@/components/quran/pronunciation-settings-card", () => ({
  PronunciationSettingsCard: require("@/test-support/mocks/stub-component").stubComponent(
    "pronunciation-card",
  ),
}));

const mockCapture = { getPermission: jest.fn(), requestPermission: jest.fn() };
const mockCreateCapture = jest.fn(() => mockCapture);
jest.mock("@/lib/quran-companion/audio/capture", () => ({
  createRecitationCapture: () => mockCreateCapture(),
}));

const MIC = en.quranCompanion.privacy;
const row = (state: string) => screen.findByRole("button", { name: `${MIC.microphone}: ${state}` });

beforeEach(() => {
  jest.mocked(isPracticeAvailable).mockReturnValue(true);
  jest.mocked(canOpenAppSettings).mockReturnValue(true);
  jest.mocked(openAppSettings).mockClear();
  mockCapture.getPermission.mockReset();
  mockCapture.requestPermission.mockReset();
  mockCapture.getPermission.mockResolvedValue("undetermined");
});

describe("PronunciationSettingsEditor", () => {
  it("shows the listener card where practice is available", async () => {
    await renderWithTheme(<PronunciationSettingsEditor />);
    expect(screen.getByText("pronunciation-card")).toBeTruthy();
  });

  it("renders nothing where practice is unavailable", async () => {
    jest.mocked(isPracticeAvailable).mockReturnValue(false);
    await renderWithTheme(<PronunciationSettingsEditor />);
    expect(screen.queryByText("pronunciation-card")).toBeNull();
  });
});

describe("MicrophoneStatusRow", () => {
  it("renders nothing and never touches the microphone where practice is unavailable", async () => {
    jest.mocked(isPracticeAvailable).mockReturnValue(false);
    await renderWithTheme(<MicrophoneStatusRow />);

    expect(screen.queryByText(MIC.microphone)).toBeNull();
    expect(mockCapture.getPermission).not.toHaveBeenCalled();
  });

  it.each([
    ["granted", MIC.micAllowed],
    ["denied", MIC.micBlocked],
    ["undetermined", MIC.micNotAsked],
  ])("labels a %s permission as %s", async (permission, label) => {
    mockCapture.getPermission.mockResolvedValue(permission);
    await renderWithTheme(<MicrophoneStatusRow />);

    expect(await row(label)).toBeTruthy();
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("falls back to 'not asked' when reading the permission fails", async () => {
    mockCapture.getPermission.mockRejectedValue(new Error("no mic"));
    await renderWithTheme(<MicrophoneStatusRow />);

    expect(await row(MIC.micNotAsked)).toBeTruthy();
  });

  it("falls back to 'not asked' when the capture stack throws synchronously", async () => {
    mockCapture.getPermission.mockImplementation(() => {
      throw new Error("native module missing");
    });
    await renderWithTheme(<MicrophoneStatusRow />);

    expect(await row(MIC.micNotAsked)).toBeTruthy();
  });

  it("opens the OS settings on native", async () => {
    mockCapture.getPermission.mockResolvedValue("denied");
    await renderWithTheme(<MicrophoneStatusRow />);

    await fireEvent.press(await row(MIC.micBlocked));

    expect(openAppSettings).toHaveBeenCalled();
    expect(mockCapture.requestPermission).not.toHaveBeenCalled();
  });

  it("asks the browser again where OS settings can't be opened", async () => {
    jest.mocked(canOpenAppSettings).mockReturnValue(false);
    mockCapture.requestPermission.mockResolvedValue("granted");
    await renderWithTheme(<MicrophoneStatusRow />);

    await fireEvent.press(await row(MIC.micNotAsked));

    expect(await row(MIC.micAllowed)).toBeTruthy();
    expect(openAppSettings).not.toHaveBeenCalled();
  });
});
