import { loadWithNativeModules } from "@/test-support/mocks/expo-native-modules";

type NativeModule = typeof import("./native");

function loadNative(fake?: Record<string, unknown>): NativeModule {
  return loadWithNativeModules(fake ? { MunibTvHome: fake } : {}, () =>
    jest.requireActual<NativeModule>("./native"),
  );
}

function workingFake() {
  return {
    isChannelSupported: jest.fn(() => true),
    publishChannel: jest.fn(async () => true),
    clearChannel: jest.fn(async () => {}),
    isTopShelfSupported: jest.fn(() => true),
    publishTopShelf: jest.fn(async () => true),
    isVoiceSearchAvailable: jest.fn(() => true),
    startVoiceSearch: jest.fn(async (prompt: string | null, language: string | null) =>
      prompt === null && language === null ? null : `${prompt}|${language}`,
    ),
  };
}

function throwingFake() {
  const boom = () => {
    throw new Error("native failure");
  };
  const reject = async () => {
    throw new Error("native failure");
  };
  return {
    isChannelSupported: boom,
    publishChannel: reject,
    clearChannel: reject,
    isTopShelfSupported: boom,
    publishTopShelf: reject,
    isVoiceSearchAvailable: boom,
    startVoiceSearch: reject,
  };
}

describe("tv-home native bridge", () => {
  describe("without the native module (phone / web)", () => {
    const bridge = loadNative();

    it("reports every surface as unsupported", () => {
      expect(bridge.isTvHomeChannelSupported()).toBe(false);
      expect(bridge.isTopShelfSupported()).toBe(false);
      expect(bridge.isTvVoiceSearchAvailable()).toBe(false);
    });

    it("no-ops the publishers and voice search", async () => {
      await expect(bridge.publishTvHomeChannel("{}")).resolves.toBe(false);
      await expect(bridge.publishTopShelf("{}", "group")).resolves.toBe(false);
      await expect(bridge.startTvVoiceSearch({ prompt: "Say" })).resolves.toBeNull();
    });
  });

  describe("with a working native module", () => {
    const fake = workingFake();
    const bridge = loadNative(fake);

    it("forwards the capability checks", () => {
      expect(bridge.isTvHomeChannelSupported()).toBe(true);
      expect(bridge.isTopShelfSupported()).toBe(true);
      expect(bridge.isTvVoiceSearchAvailable()).toBe(true);
    });

    it("forwards payloads to the publishers", async () => {
      await expect(bridge.publishTvHomeChannel('{"a":1}')).resolves.toBe(true);
      expect(fake.publishChannel).toHaveBeenCalledWith('{"a":1}');
      await expect(bridge.publishTopShelf('{"b":2}', "group.app")).resolves.toBe(true);
      expect(fake.publishTopShelf).toHaveBeenCalledWith('{"b":2}', "group.app");
    });

    it("passes prompt and language to voice search", async () => {
      await expect(bridge.startTvVoiceSearch({ prompt: "Say", language: "ar" })).resolves.toBe(
        "Say|ar",
      );
      expect(fake.startVoiceSearch).toHaveBeenLastCalledWith("Say", "ar");
    });

    it("sends null for an omitted prompt and language", async () => {
      await expect(bridge.startTvVoiceSearch({})).resolves.toBeNull();
      expect(fake.startVoiceSearch).toHaveBeenLastCalledWith(null, null);
    });
  });

  describe("with a native module that throws", () => {
    const bridge = loadNative(throwingFake());

    it("falls back to unsupported for the capability checks", () => {
      expect(bridge.isTvHomeChannelSupported()).toBe(false);
      expect(bridge.isTopShelfSupported()).toBe(false);
      expect(bridge.isTvVoiceSearchAvailable()).toBe(false);
    });

    it("resolves false when publishing fails", async () => {
      await expect(bridge.publishTvHomeChannel("{}")).resolves.toBe(false);
      await expect(bridge.publishTopShelf("{}", "group")).resolves.toBe(false);
    });

    it("rejects voice search when no recognizer exists", async () => {
      await expect(bridge.startTvVoiceSearch({ prompt: "Say" })).rejects.toThrow("native failure");
    });
  });
});
