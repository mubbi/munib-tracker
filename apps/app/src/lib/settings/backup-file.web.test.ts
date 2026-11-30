import * as DocumentPicker from "expo-document-picker";

import { fakeResponse, mockFetch } from "@/test-support/fetch";

import { backupFileName, pickBackupFileText, saveBackupFile } from "./backup-file.web";
import { backupFileName as sharedBackupFileName } from "./backup-file-types";

jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));

const getDocument = DocumentPicker.getDocumentAsync as jest.Mock;
const g = globalThis as Record<string, unknown>;

describe("saveBackupFile (web download)", () => {
  const originalDocument = g.document;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;

  afterEach(() => {
    jest.useRealTimers();
    if (originalDocument === undefined) delete g.document;
    else g.document = originalDocument;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  });

  it("is unavailable without a DOM", async () => {
    delete g.document;
    await expect(saveBackupFile("{}", "a.json", "Save")).resolves.toBe("unavailable");
  });

  it("is unavailable without object URLs", async () => {
    g.document = {};
    (URL as unknown as Record<string, unknown>).createObjectURL = undefined;
    await expect(saveBackupFile("{}", "a.json", "Save")).resolves.toBe("unavailable");
  });

  it("downloads the text as a JSON file and frees the blob later", async () => {
    jest.useFakeTimers();
    const link = { click: jest.fn(), remove: jest.fn() } as Record<string, unknown>;
    const appendChild = jest.fn();
    g.document = { createElement: jest.fn(() => link), body: { appendChild } };
    const blobs: Blob[] = [];
    URL.createObjectURL = jest.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:backup";
    });
    URL.revokeObjectURL = jest.fn();

    await expect(saveBackupFile('{"v":1}', "munib-backup.json", "Save")).resolves.toBe("saved");

    expect(blobs[0]?.type).toBe("application/json");
    await expect(blobs[0]?.text()).resolves.toBe('{"v":1}');
    expect(link).toMatchObject({
      href: "blob:backup",
      download: "munib-backup.json",
      rel: "noopener",
    });
    expect(appendChild).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledTimes(1);
    expect(link.remove).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    jest.advanceTimersByTime(10_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:backup");
  });
});

describe("pickBackupFileText (web picker)", () => {
  beforeEach(() => getDocument.mockReset());

  it("returns null when the picker is cancelled", async () => {
    getDocument.mockResolvedValue({ canceled: true, assets: null });
    await expect(pickBackupFileText()).resolves.toBeNull();
    expect(getDocument).toHaveBeenCalledWith({
      type: ["application/json", "text/plain", ".json"],
      multiple: false,
    });
  });

  it("returns null when no asset came back", async () => {
    getDocument.mockResolvedValue({ canceled: false, assets: [] });
    await expect(pickBackupFileText()).resolves.toBeNull();
  });

  it("returns null when assets are missing", async () => {
    getDocument.mockResolvedValue({ canceled: false });
    await expect(pickBackupFileText()).resolves.toBeNull();
  });

  it("reads the picked File directly", async () => {
    getDocument.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "blob:x", file: { text: async () => "file text" } }],
    });
    await expect(pickBackupFileText()).resolves.toBe("file text");
  });

  it("falls back to fetching the asset uri", async () => {
    const fetchMock = mockFetch(fakeResponse("fetched text"));
    getDocument.mockResolvedValue({ canceled: false, assets: [{ uri: "blob:picked" }] });
    await expect(pickBackupFileText()).resolves.toBe("fetched text");
    expect(fetchMock).toHaveBeenCalledWith("blob:picked");
  });
});

it("re-exports backupFileName", () => {
  expect(backupFileName).toBe(sharedBackupFileName);
});
