import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";

import { deletePath } from "@/lib/native-file-store";

import { BACKUP_FILE_CLEANUP_MS, pickBackupFileText, saveBackupFile } from "./backup-file";

const mockFileText = jest.fn(async () => "{}");
jest.mock("expo-file-system", () => ({
  File: jest.fn().mockImplementation(() => ({
    write: jest.fn(async () => undefined),
    text: mockFileText,
  })),
}));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
const mockEnv = { tv: false, cacheDir: "file:///cache/" };
jest.mock("@/lib/native-file-store", () => ({
  cacheDirectoryUri: () => mockEnv.cacheDir,
  deletePath: jest.fn(),
}));
jest.mock("@/lib/platform/is-tv", () => ({ isTV: () => mockEnv.tv }));

const removed = () => (deletePath as jest.Mock).mock.calls.map(([uri]) => uri);

beforeEach(() => {
  jest.useFakeTimers();
  mockEnv.tv = false;
  mockEnv.cacheDir = "file:///cache/";
  (deletePath as jest.Mock).mockClear();
});
afterEach(() => jest.useRealTimers());

describe("saveBackupFile (B-34)", () => {
  it("keeps the shared file for share targets that read it later, then deletes it", async () => {
    await expect(saveBackupFile("{}", "backup-a.json", "Save")).resolves.toBe("saved");
    // Only the pre-write clean slate — the shared copy survives the sheet closing.
    expect(removed()).toEqual(["file:///cache/backup-a.json"]);
    jest.advanceTimersByTime(BACKUP_FILE_CLEANUP_MS);
    expect(removed()).toEqual(["file:///cache/backup-a.json", "file:///cache/backup-a.json"]);
  });

  it("the next save removes a copy still waiting for cleanup", async () => {
    await saveBackupFile("{}", "backup-a.json", "Save");
    await saveBackupFile("{}", "backup-b.json", "Save");
    expect(removed()).toContain("file:///cache/backup-a.json");
    (deletePath as jest.Mock).mockClear();
    jest.advanceTimersByTime(BACKUP_FILE_CLEANUP_MS);
    // a was already cleaned; only b's timer still deletes.
    expect(removed()).toEqual(["file:///cache/backup-b.json"]);
  });

  it("deletes the file at once when sharing fails", async () => {
    (Sharing.shareAsync as jest.Mock).mockRejectedValueOnce(new Error("share failed"));
    await expect(saveBackupFile("{}", "backup-c.json", "Save")).rejects.toThrow("share failed");
    expect(removed()).toEqual(["file:///cache/backup-c.json", "file:///cache/backup-c.json"]);
  });
});

describe("saveBackupFile availability", () => {
  it("is unavailable on TV", async () => {
    mockEnv.tv = true;
    await expect(saveBackupFile("{}", "b.json", "Save")).resolves.toBe("unavailable");
    expect(Sharing.shareAsync).not.toHaveBeenCalledWith("file:///cache/b.json", expect.anything());
  });

  it("is unavailable without a cache directory", async () => {
    mockEnv.cacheDir = "";
    await expect(saveBackupFile("{}", "b.json", "Save")).resolves.toBe("unavailable");
  });

  it("is unavailable when the share sheet isn't", async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValueOnce(false);
    await expect(saveBackupFile("{}", "b.json", "Save")).resolves.toBe("unavailable");
    expect(removed()).toEqual([]);
  });
});

describe("pickBackupFileText (native picker)", () => {
  const getDocument = DocumentPicker.getDocumentAsync as jest.Mock;

  beforeEach(() => {
    getDocument.mockReset();
    mockFileText.mockClear();
  });

  it("returns null on TV without opening the picker", async () => {
    mockEnv.tv = true;
    await expect(pickBackupFileText()).resolves.toBeNull();
    expect(getDocument).not.toHaveBeenCalled();
  });

  it("returns null when the picker is cancelled", async () => {
    getDocument.mockResolvedValue({ canceled: true, assets: null });
    await expect(pickBackupFileText()).resolves.toBeNull();
    expect(getDocument).toHaveBeenCalledWith({
      type: ["application/json", "text/plain", "*/*"],
      copyToCacheDirectory: true,
      multiple: false,
    });
  });

  it("returns null when no asset came back", async () => {
    getDocument.mockResolvedValue({ canceled: false });
    await expect(pickBackupFileText()).resolves.toBeNull();
  });

  it("reads the cached copy and then deletes it", async () => {
    mockFileText.mockResolvedValueOnce('{"v":2}');
    getDocument.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///cache/pick.json" }],
    });
    await expect(pickBackupFileText()).resolves.toBe('{"v":2}');
    expect(removed()).toEqual(["file:///cache/pick.json"]);
  });

  it("still deletes the cached copy when reading fails", async () => {
    mockFileText.mockRejectedValueOnce(new Error("unreadable"));
    getDocument.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///cache/bad.json" }] });
    await expect(pickBackupFileText()).rejects.toThrow("unreadable");
    expect(removed()).toEqual(["file:///cache/bad.json"]);
  });
});
