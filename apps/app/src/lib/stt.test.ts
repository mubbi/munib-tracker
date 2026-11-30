import { afterEach, describe, expect, it, jest } from "@jest/globals";

const mockIsRecognitionAvailable = jest.fn(() => true);
const mockRequestPermissions = jest.fn(async () => ({
  granted: true,
  canAskAgain: true,
  status: "granted",
}));
const mockStart = jest.fn();
const mockStop = jest.fn();
const mockAbort = jest.fn();

jest.mock("expo-speech-recognition", () => ({
  ExpoSpeechRecognitionModule: {
    isRecognitionAvailable: () => mockIsRecognitionAvailable(),
    requestPermissionsAsync: () => mockRequestPermissions(),
    start: (...args: unknown[]) => mockStart(...args),
    stop: () => mockStop(),
    abort: () => mockAbort(),
  },
}));

import {
  abortStt,
  classifySttError,
  isSttAvailable,
  mergeSttTranscript,
  normalizeSttVolume,
  requestSttPermissions,
  resolveSttLang,
  startStt,
  stopStt,
  sttLangCandidates,
} from "@/lib/stt";
import { usePlatformSwitch } from "@/test-support/platform";

describe("stt", () => {
  const onPlatform = usePlatformSwitch();

  afterEach(() => {
    mockRequestPermissions.mockClear();
  });

  it("reports availability from the native module", () => {
    mockIsRecognitionAvailable.mockReturnValueOnce(true);
    expect(isSttAvailable()).toBe(true);
    mockIsRecognitionAvailable.mockReturnValueOnce(false);
    expect(isSttAvailable()).toBe(false);
  });

  it("requests permissions and returns a simple grant flag", async () => {
    onPlatform({ OS: "ios" });
    mockRequestPermissions.mockResolvedValueOnce({
      granted: false,
      canAskAgain: true,
      status: "denied",
    });
    await expect(requestSttPermissions()).resolves.toEqual({
      granted: false,
      canAskAgain: true,
    });
    expect(mockRequestPermissions).toHaveBeenCalledTimes(1);
  });

  it("skips the unsupported permission API on web", async () => {
    onPlatform({ OS: "web" });
    await expect(requestSttPermissions()).resolves.toEqual({
      granted: true,
      canAskAgain: true,
    });
    expect(mockRequestPermissions).not.toHaveBeenCalled();
  });

  it("starts recognition with interim results and volume metering", () => {
    startStt({ lang: "ar-SA", volumeMetering: true });
    expect(mockStart).toHaveBeenCalledWith(
      expect.objectContaining({
        lang: "ar-SA",
        interimResults: true,
        continuous: true,
        maxAlternatives: 1,
        volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
      }),
    );
    expect(mockStart.mock.calls[0]?.[0]).not.toHaveProperty("requiresOnDeviceRecognition");
  });

  it("reports web availability from the browser Speech API module", () => {
    onPlatform({ OS: "web" });
    mockIsRecognitionAvailable.mockReturnValueOnce(true);
    expect(isSttAvailable()).toBe(true);
    mockIsRecognitionAvailable.mockReturnValueOnce(false);
    expect(isSttAvailable()).toBe(false);
  });

  it("starts web recognition without native volume metering", () => {
    onPlatform({ OS: "web" });
    mockStart.mockClear();
    startStt({ lang: "en-US", volumeMetering: true });
    expect(mockStart).toHaveBeenCalledWith(expect.objectContaining({ lang: "en-US" }));
    expect(mockStart.mock.calls[0]?.[0]).not.toHaveProperty("volumeChangeEventOptions");
  });

  it("orders language fallbacks without leaving Arabic for Arabic fields", () => {
    expect(sttLangCandidates("en", "arabic")).toEqual(["ar-SA", "ar"]);
    const urdu = sttLangCandidates("ur", "other");
    expect(urdu[0]).toMatch(/^ur/);
    expect(urdu.at(-1)).toBe("en-US");
    expect(sttLangCandidates("en", "other")).not.toContain("ar");
  });

  it("normalizes recognizer volume to 0→1", () => {
    expect(normalizeSttVolume(-2)).toBe(0);
    expect(normalizeSttVolume(10)).toBe(1);
    expect(normalizeSttVolume(4)).toBeCloseTo(0.5);
  });

  it("stops and aborts safely", () => {
    stopStt();
    abortStt();
    expect(mockStop).toHaveBeenCalled();
    expect(mockAbort).toHaveBeenCalled();
  });

  it("resolves Arabic field lang to ar-SA", () => {
    expect(resolveSttLang("en", "arabic")).toBe("ar-SA");
    expect(resolveSttLang("ur", "other")).toMatch(/^ur/);
  });

  it("merges transcript segments without duplicating", () => {
    expect(mergeSttTranscript("", "بسم الله")).toBe("بسم الله");
    expect(mergeSttTranscript("Subhanallah", "Alhamdulillah")).toBe("Subhanallah Alhamdulillah");
    expect(mergeSttTranscript("  hello  ", "  ")).toBe("  hello  ");
  });

  it("classifies recognition errors", () => {
    expect(classifySttError("not-allowed")).toBe("permission");
    expect(classifySttError("no-speech")).toBe("noSpeech");
    expect(classifySttError("service-not-allowed")).toBe("unavailable");
    expect(classifySttError("audio-capture")).toBe("unavailable");
    expect(classifySttError("network")).toBe("generic");
  });
  it("classifies the remaining recognizer codes", () => {
    expect(classifySttError("speech-timeout")).toBe("noSpeech");
    expect(classifySttError("language-not-supported")).toBe("unavailable");
    expect(classifySttError("aborted")).toBe("generic");
  });

  it("uses region-qualified overrides for bare locale tags", () => {
    expect(resolveSttLang("ar")).toBe("ar-SA");
    expect(resolveSttLang("ur")).toBe("ur-PK");
    expect(resolveSttLang("ku")).toBe("ckb-IQ");
    expect(resolveSttLang("fr")).toBe("fr-FR");
    expect(sttLangCandidates("fr")).toEqual(["fr-FR", "fr", "en-US"]);
    expect(sttLangCandidates("en")).toEqual(["en-US", "en"]);
  });

  it("reports unavailable when the native availability check throws", () => {
    mockIsRecognitionAvailable.mockImplementationOnce(() => {
      throw new Error("no module");
    });
    expect(isSttAvailable()).toBe(false);
  });

  it("denies permissions when the native request throws", async () => {
    onPlatform({ OS: "android" });
    mockRequestPermissions.mockRejectedValueOnce(new Error("boom"));
    await expect(requestSttPermissions()).resolves.toEqual({
      granted: false,
      canAskAgain: false,
    });
  });

  it("does nothing on TV", async () => {
    onPlatform({ OS: "android", isTV: true });
    mockIsRecognitionAvailable.mockClear();
    mockStart.mockClear();
    mockStop.mockClear();
    mockAbort.mockClear();
    expect(isSttAvailable()).toBe(false);
    await expect(requestSttPermissions()).resolves.toEqual({
      granted: false,
      canAskAgain: false,
    });
    startStt({ lang: "en-US" });
    stopStt();
    abortStt();
    expect(mockIsRecognitionAvailable).not.toHaveBeenCalled();
    expect(mockRequestPermissions).not.toHaveBeenCalled();
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockStop).not.toHaveBeenCalled();
    expect(mockAbort).not.toHaveBeenCalled();
  });

  it("starts with caller options and swallows stop / abort errors", () => {
    onPlatform({ OS: "ios" });
    mockStart.mockClear();
    startStt({ lang: "ur-PK", continuous: false, interimResults: false });
    expect(mockStart).toHaveBeenCalledWith({
      lang: "ur-PK",
      interimResults: false,
      continuous: false,
      maxAlternatives: 1,
    });
    mockStop.mockImplementationOnce(() => {
      throw new Error("not started");
    });
    mockAbort.mockImplementationOnce(() => {
      throw new Error("not started");
    });
    expect(() => stopStt()).not.toThrow();
    expect(() => abortStt()).not.toThrow();
  });
});
