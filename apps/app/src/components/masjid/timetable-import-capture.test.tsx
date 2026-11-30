import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import { Linking } from "react-native";

import { TimetableImportCapture } from "@/components/masjid/timetable-import-capture";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/timetable-ocr", () => ({
  ocrDownloadAccepted: jest.fn(() => true),
  ocrDownloadBytes: jest.fn((options: { arabic?: boolean } = {}) =>
    options.arabic ? 15_400_000 : 12_000_000,
  ),
}));

const ocr = jest.requireMock("@/lib/timetable-ocr") as { ocrDownloadAccepted: jest.Mock };

type Props = ComponentProps<typeof TimetableImportCapture>;

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    masjidName: "East Masjid",
    locale: "en",
    notice: null,
    arabic: false,
    keepPhoto: false,
    permissionDenied: false,
    onArabicChange: jest.fn(),
    onKeepPhotoChange: jest.fn(),
    onPick: jest.fn(),
    onTypeInstead: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<TimetableImportCapture {...props} />);
  return props;
}

beforeEach(() => ocr.ocrDownloadAccepted.mockReturnValue(true));
afterEach(() => jest.restoreAllMocks());

describe("TimetableImportCapture (native)", () => {
  it("offers camera + library with the on-device badge and no notice", async () => {
    const props = await setup();
    expect(
      screen.getByText(
        "Import the iqamah times for East Masjid from a printed daily board or monthly sheet.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Processed on your phone — the photo is never uploaded")).toBeTruthy();
    expect(screen.queryByText("No timetable found")).toBeNull();
    expect(screen.queryByText(/Also read Arabic text/)).toBeNull();
    expect(screen.queryByText(/Camera access is off/)).toBeNull();
    await fireEvent.press(screen.getByText("Take a photo"));
    await fireEvent.press(screen.getByText("Choose a photo"));
    expect(props.onPick).toHaveBeenNthCalledWith(1, "camera");
    expect(props.onPick).toHaveBeenNthCalledWith(2, "library");
  });

  it("toggles keeping the photo", async () => {
    const props = await setup({ keepPhoto: true });
    await fireEvent.press(screen.getByRole("switch", { name: "Keep the photo while I check" }));
    expect(props.onKeepPhotoChange).toHaveBeenCalledWith(false);
  });

  it("shows the empty-read notice with the mark-on-photo offer", async () => {
    const onMark = jest.fn();
    const props = await setup({ notice: "empty", onMark });
    expect(screen.getByText("No timetable found")).toBeTruthy();
    expect(screen.getByText(/We couldn't find Salah names and times/)).toBeTruthy();
    expect(screen.getByText(/LED boards and unusual layouts/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Mark the times on the photo"));
    expect(onMark).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Type the times instead"));
    expect(props.onTypeInstead).toHaveBeenCalledTimes(1);
  });

  it("shows the error notice without the mark offer", async () => {
    await setup({ notice: "error" });
    expect(screen.getByText("Couldn't read the photo")).toBeTruthy();
    expect(screen.getByText(/Something went wrong while reading the photo/)).toBeTruthy();
    expect(screen.queryByText(/LED boards and unusual layouts/)).toBeNull();
    expect(screen.queryByText("Mark the times on the photo")).toBeNull();
  });

  it("explains a denied camera and opens Settings", async () => {
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    await setup({ permissionDenied: true });
    expect(screen.getByText(/Camera access is off/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Open Settings"));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });
});

describe("TimetableImportCapture (web)", () => {
  const onPlatform = usePlatformSwitch();

  it("shows the download size, the Arabic toggle and a download-first library button", async () => {
    onPlatform({ OS: "web" });
    ocr.ocrDownloadAccepted.mockReturnValue(false);
    const props = await setup({ arabic: true });
    expect(
      screen.getByText("Processed in this browser — the photo is never uploaded"),
    ).toBeTruthy();
    expect(screen.getByText(/downloads about 15.4 MB of text-reading data/)).toBeTruthy();
    expect(screen.queryByText("Take a photo")).toBeNull();
    await fireEvent.press(screen.getByRole("switch", { name: "Also read Arabic text (+3.4 MB)" }));
    expect(props.onArabicChange).toHaveBeenCalledWith(false);
    await fireEvent.press(screen.getByText("Download and choose a photo"));
    expect(props.onPick).toHaveBeenCalledWith("library");
  });

  it("says the data is cached once the download was accepted", async () => {
    onPlatform({ OS: "web" });
    await setup();
    expect(screen.getByText("Text-reading data is already saved in this browser.")).toBeTruthy();
    expect(screen.getByText("Choose a photo")).toBeTruthy();
  });
});
