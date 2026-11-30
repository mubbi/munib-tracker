import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Text } from "react-native";
import { RootDataGate } from "@/components/quran/roots/root-data-gate";
import { QAC_DOWNLOAD_MB } from "@/lib/quran-morphology/source";
import {
  type DownloadRequest,
  quranRootsStore,
  type RootDataStatus,
} from "@/stores/quran-roots-store";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

const mockPrefs = { wifiOnlyDownload: true };
jest.mock("@/stores/quran-companion-prefs-store", () => ({
  useEnsureCompanionPrefsLoaded: () => {},
  useCompanionPrefs: () => mockPrefs,
}));

const ensure = jest.fn(async () => {});
const download = jest.fn<
  Promise<DownloadRequest>,
  [{ wifiOnly: boolean; allowCellular?: boolean }]
>(async () => "started");
const cancel = jest.fn();

const DOWNLOAD = `Download word-root data (${QAC_DOWNLOAD_MB} MB)`;

async function setup(
  status: RootDataStatus,
  extra: Partial<{ progress: number; error: "no-connection" | null }> = {},
) {
  quranRootsStore.setState({
    status,
    progress: extra.progress ?? 0,
    error: extra.error ?? null,
    index: null,
    ensure,
    download,
    cancel,
  });
  await renderWithTheme(
    <RootDataGate>
      <Text>root search ready</Text>
    </RootDataGate>,
  );
}

describe("RootDataGate", () => {
  beforeEach(() => {
    ensure.mockClear();
    download.mockClear();
    download.mockResolvedValue("started");
    cancel.mockClear();
    mockPrefs.wifiOnlyDownload = true;
  });

  it("renders its children once the index is ready (and ensures it on mount)", async () => {
    await setup("ready");
    expect(screen.getByText("root search ready")).toBeTruthy();
    expect(ensure).toHaveBeenCalled();
  });

  it.each(["idle", "checking"] as const)("shows a loading skeleton while %s", async (status) => {
    await setup(status);
    expect(screen.getByLabelText("Loading word-root data…")).toBeTruthy();
    expect(screen.queryByText("root search ready")).toBeNull();
  });

  it("shows download progress with a cancel action", async () => {
    await setup("downloading", { progress: 0.426 });
    expect(screen.getByText("Downloading… 43%")).toBeTruthy();
    expect(
      screen.queryByText("This happens once on this device. You can keep using the app."),
    ).toBeNull();
    await fireEvent.press(screen.getByText("Cancel"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("shows the verifying step without a cancel action", async () => {
    await setup("verifying", { progress: 0.2 });
    expect(screen.getByText("Checking the file…")).toBeTruthy();
    expect(screen.queryByText("Cancel")).toBeNull();
  });

  it("shows build progress with the one-time hint", async () => {
    await setup("building", { progress: 0.5 });
    expect(screen.getByText("Preparing the root index… 50%")).toBeTruthy();
    expect(
      screen.getByText("This happens once on this device. You can keep using the app."),
    ).toBeTruthy();
  });

  it("starts the Wi-Fi-only download from the first-use card", async () => {
    await setup("needs-download");
    expect(screen.getByText("Follows your Wi-Fi-only download setting.")).toBeTruthy();
    await fireEvent.press(screen.getByText(DOWNLOAD));
    await waitFor(() =>
      expect(download).toHaveBeenCalledWith({ wifiOnly: true, allowCellular: false }),
    );
    expect(screen.queryByText("Download on mobile data?")).toBeNull();
  });

  it("omits the Wi-Fi note when cellular downloads are allowed", async () => {
    mockPrefs.wifiOnlyDownload = false;
    await setup("needs-download");
    expect(screen.queryByText("Follows your Wi-Fi-only download setting.")).toBeNull();
    await fireEvent.press(screen.getByText(DOWNLOAD));
    await waitFor(() =>
      expect(download).toHaveBeenCalledWith({ wifiOnly: false, allowCellular: false }),
    );
  });

  it("asks before using mobile data and downloads anyway on confirm", async () => {
    download.mockResolvedValueOnce("needs-cellular-confirm");
    await setup("needs-download");
    await fireEvent.press(screen.getByText(DOWNLOAD));
    expect(await screen.findByText("Download on mobile data?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Download anyway"));
    await waitFor(() =>
      expect(download).toHaveBeenLastCalledWith({ wifiOnly: true, allowCellular: true }),
    );
    await waitFor(() => expect(screen.queryByText("Download on mobile data?")).toBeNull());
  });

  it("dismisses the mobile-data prompt on cancel", async () => {
    download.mockResolvedValueOnce("needs-cellular-confirm");
    await setup("needs-download");
    await fireEvent.press(screen.getByText(DOWNLOAD));
    expect(await screen.findByText("Download on mobile data?")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Download on mobile data?")).toBeNull());
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("dismisses the mobile-data prompt when the sheet is closed", async () => {
    download.mockResolvedValueOnce("needs-cellular-confirm");
    await setup("needs-download");
    await fireEvent.press(screen.getByText(DOWNLOAD));
    expect(await screen.findByText("Download on mobile data?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    await waitFor(() => expect(screen.queryByText("Download on mobile data?")).toBeNull());
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("shows the typed error with a retry", async () => {
    await setup("failed", { error: "no-connection" });
    expect(screen.getByText("No connection. Connect to the internet and try again.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
  });
});
