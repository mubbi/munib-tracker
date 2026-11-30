import {
  clearAudioCache,
  clearAudioCacheInflight,
  getAudioCacheInfo,
  invalidateCachedAudioUri,
  peekNativeCachedAudioUri,
  prefetchAudioUri,
  resolveCachedAudioUri,
} from "@/lib/audio-cache";
import * as nativeFileStore from "@/lib/native-file-store";
import {
  type MockNativeFile,
  mockDeletePath,
  mockDownloadToUri,
  mockNativeFileStore,
  mockNativeFiles,
  resetNativeFileStoreMock,
} from "@/test-support/mocks/native-file-store";

jest.mock(
  "@/lib/native-file-store",
  () => require("@/test-support/mocks/native-file-store").nativeFileStoreMock,
);
jest.mock("@/lib/cache-prefs", () => ({ shouldCacheAudio: () => true }));

const AYAH = "https://everyayah.com/data/Alafasy_128kbps/001001.mp3";
const AUDIO_DIR = "file:///doc/munib-audio/";

const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  resetNativeFileStoreMock();
  clearAudioCacheInflight();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("native audio cache without a documents directory", () => {
  beforeEach(() => {
    mockNativeFileStore.documentDir = null;
  });

  it("streams the remote URL and never downloads", async () => {
    await expect(resolveCachedAudioUri(AYAH)).resolves.toBe(AYAH);
    await expect(peekNativeCachedAudioUri(AYAH)).resolves.toBeNull();
    prefetchAudioUri(AYAH);
    await settle();
    expect(mockDownloadToUri).not.toHaveBeenCalled();
  });

  it("reports an empty cache", async () => {
    await expect(getAudioCacheInfo()).resolves.toEqual({ bytes: 0, count: 0 });
  });

  it("has nothing to invalidate or clear", async () => {
    await invalidateCachedAudioUri(AYAH);
    await clearAudioCache();
    expect(mockDeletePath).not.toHaveBeenCalled();
  });
});

describe("native audio cache when the file store fails", () => {
  it("streams the remote URL when the cached file cannot be inspected", async () => {
    jest.spyOn(nativeFileStore, "fileInfo").mockImplementation(() => {
      throw new Error("io");
    });
    await expect(peekNativeCachedAudioUri(AYAH)).resolves.toBeNull();
    await expect(resolveCachedAudioUri(AYAH)).resolves.toBe(AYAH);
    expect(mockDownloadToUri).not.toHaveBeenCalled();
  });

  it("counts entries it cannot size but only sums known sizes", async () => {
    mockNativeFiles.set(`${AUDIO_DIR}a.mp3`, { size: 300 });
    mockNativeFiles.set(`${AUDIO_DIR}b.mp3`, { size: undefined } as unknown as MockNativeFile);
    await expect(getAudioCacheInfo()).resolves.toEqual({ bytes: 300, count: 2 });
  });

  it("reports an empty cache when the folder cannot be read", async () => {
    mockNativeFiles.set(`${AUDIO_DIR}a.mp3`, { size: 300 });
    mockNativeFileStore.directoriesExist = new Error("permission denied");
    await expect(getAudioCacheInfo()).resolves.toEqual({ bytes: 0, count: 0 });
  });
});
