import { loadOnPlatformWithNativeModules } from "@/test-support/mocks/expo-native-modules";

type Recognize = typeof import("./recognize");

let restore: () => void = () => {};
afterEach(() => restore());

function load(module: object | null): Recognize {
  const loaded = loadOnPlatformWithNativeModules(
    { OS: "ios" },
    module ? { MunibTextRecognition: module } : {},
    () => require("./recognize"),
  );
  restore = loaded.restore;
  return loaded.module as Recognize;
}

describe("native text recognition (recognize.ts)", () => {
  it("is unavailable when the module reports no support", () => {
    const recognize = load({ isSupported: () => false, recognize: jest.fn() });
    expect(recognize.ocrAvailability()).toBe("unavailable");
  });

  it("is unavailable when the support check itself throws", () => {
    const recognize = load({
      isSupported: () => {
        throw new Error("Vision missing");
      },
      recognize: jest.fn(),
    });
    expect(recognize.ocrAvailability()).toBe("unavailable");
  });

  it("needs no download, keeps no marked-area reader and no LED second read", async () => {
    const recognize = load({ isSupported: () => true, recognize: jest.fn() });
    expect(recognize.ocrDownloadBytes({ arabic: true })).toBe(0);
    expect(recognize.ocrDownloadAccepted()).toBe(true);
    await expect(recognize.recognizeEnhanced("file:///x.jpg")).resolves.toBeNull();
    await expect(
      recognize.recognizeEnhanced("file:///x.jpg", { arabic: true }),
    ).resolves.toBeNull();
    await expect(
      recognize.readRegion("file:///x.jpg", { x: 0, y: 0, w: 1, h: 1 }),
    ).resolves.toBeNull();
    await expect(recognize.releaseRegionReader()).resolves.toBeUndefined();
  });

  it("normalises an empty or malformed native result to an empty read", async () => {
    const native = {
      isSupported: () => true,
      recognize: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ tokens: "nope", width: "wide", height: undefined }),
    };
    const recognize = load(native);
    const empty = { tokens: [], width: 0, height: 0 };
    await expect(recognize.recognizeImage("file:///a.jpg", { arabic: true })).resolves.toEqual(
      empty,
    );
    await expect(recognize.recognizeImage("file:///b.jpg")).resolves.toEqual(empty);
  });
});
