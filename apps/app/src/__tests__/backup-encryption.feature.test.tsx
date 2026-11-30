import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import BackupScreen from "@/app/settings/backup";
import { DB_KEYS } from "@/db/keys";
import { writeJSON } from "@/db/store";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetToastMock } from "@/test-support/mocks/toast-provider";
import { OTHER_PASSPHRASE, TEST_PASSPHRASE } from "@/test-support/mocks/vault";
import { renderWithProviders } from "@/test-support/render";

/** MOB-SEC-10: optional passphrase on backup export, passphrase prompt on restore. */

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock(
  "@/providers/app-version-provider",
  () => require("@/test-support/mocks/app-version-provider").appVersionProviderMock,
);

const mockSaveBackupFile = jest.fn(async (_text: string, _name: string, _title: string) => "saved");
const mockPickBackupFileText = jest.fn(async (): Promise<string | null> => null);
jest.mock("@/lib/settings/backup-file", () => ({
  ...jest.requireActual("@/lib/settings/backup-file-types"),
  saveBackupFile: (text: string, name: string, title: string) =>
    mockSaveBackupFile(text, name, title),
  pickBackupFileText: () => mockPickBackupFileText(),
}));
const mockApplyBackup = jest.fn(async (_file: unknown) => undefined);
jest.mock("@/lib/backup", () => ({
  ...jest.requireActual("@/lib/backup"),
  applyBackup: (file: unknown) => mockApplyBackup(file),
}));
jest.mock("@/stores/reload-all-stores", () => ({ reloadAllStores: async () => undefined }));

jest.setTimeout(30_000);

beforeEach(async () => {
  jest.clearAllMocks();
  resetToastMock();
  resetExpoRouterMock();
  await writeJSON(DB_KEYS.prayerLogs, {
    a: { id: "a", prayerId: "fajr", date: "2026-06-01", status: "completed" },
  });
});

async function encryptedBackupText(): Promise<string> {
  const lib = jest.requireActual("@/lib/backup");
  return lib.encryptBackup(await lib.exportBackup("2026-06-02T10:00:00.000Z"), TEST_PASSPHRASE);
}

describe("Backup encryption", () => {
  it("warns that a backup without a passphrase is readable", async () => {
    await renderWithProviders(<BackupScreen />);
    expect(screen.getByText(/anyone who opens the file can read it/)).toBeTruthy();
    expect(screen.getByText(/The text is readable by anyone/)).toBeTruthy();
  });

  it("saves an encrypted envelope once a passphrase is chosen and confirmed", async () => {
    await renderWithProviders(<BackupScreen />);
    await fireEvent.press(screen.getByRole("checkbox", { name: "Protect with a passphrase" }));

    const save = screen.getByRole("button", { name: "Save backup file" });
    expect(save.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Passphrase"), TEST_PASSPHRASE);
    await fireEvent.changeText(screen.getByLabelText("Confirm passphrase"), TEST_PASSPHRASE);
    expect(screen.getByText(/The text is encrypted/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Save backup file" }));

    await waitFor(() => expect(mockSaveBackupFile).toHaveBeenCalled());
    const [text] = mockSaveBackupFile.mock.calls[0] ?? [];
    const saved = JSON.parse(text ?? "");
    expect(saved).toMatchObject({ app: "munib-tracker", kind: "encrypted-backup", v: 1 });
    expect(text).not.toContain("fajr");
    expect(text).not.toContain(TEST_PASSPHRASE);
  });

  it("asks for the passphrase on restore; a wrong one restores nothing", async () => {
    mockPickBackupFileText.mockResolvedValueOnce(await encryptedBackupText());
    await renderWithProviders(<BackupScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Choose backup file" }));
    await waitFor(() => expect(screen.getByText("Encrypted backup")).toBeTruthy());
    expect(screen.queryByText("Ready to restore")).toBeNull();

    await fireEvent.changeText(screen.getByLabelText("Backup passphrase"), OTHER_PASSPHRASE);
    await fireEvent.press(screen.getByRole("button", { name: "Unlock backup" }));
    await waitFor(() =>
      expect(
        screen.getByText("That passphrase doesn't open this backup. Nothing was restored."),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Ready to restore")).toBeNull();
    expect(mockApplyBackup).not.toHaveBeenCalled();
  });

  it("unlocks with the right passphrase and shows the usual preview before the confirm", async () => {
    mockPickBackupFileText.mockResolvedValueOnce(await encryptedBackupText());
    await renderWithProviders(<BackupScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Choose backup file" }));
    await waitFor(() => expect(screen.getByText("Encrypted backup")).toBeTruthy());

    await fireEvent.changeText(screen.getByLabelText("Backup passphrase"), TEST_PASSPHRASE);
    await fireEvent.press(screen.getByRole("button", { name: "Unlock backup" }));

    await waitFor(() => expect(screen.getByText("Ready to restore")).toBeTruthy());
    expect(screen.getByText("Salah logs: 1")).toBeTruthy();
    expect(screen.queryByText("Encrypted backup")).toBeNull();
    expect(mockApplyBackup).not.toHaveBeenCalled();
  });

  it("explains a damaged encrypted file inline", async () => {
    const envelope = JSON.parse(await encryptedBackupText());
    mockPickBackupFileText.mockResolvedValueOnce(JSON.stringify({ ...envelope, ct: "AAAA" }));
    await renderWithProviders(<BackupScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Choose backup file" }));
    await waitFor(() =>
      expect(
        screen.getByText("This backup is damaged or incomplete. Nothing was restored."),
      ).toBeTruthy(),
    );
  });
});
