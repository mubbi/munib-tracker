import * as Speech from "expo-speech";

import { captureAppException } from "@/lib/sentry";
import { getTtsVoices, resetTtsVoicesCache, speak } from "@/lib/tts";
import { installBrowser } from "@/test-support/browser";
import { usePlatformSwitch } from "@/test-support/platform";

jest.mock("expo-speech", () => ({
  speak: jest.fn(),
  stop: jest.fn(async () => undefined),
  pause: jest.fn(async () => undefined),
  resume: jest.fn(async () => undefined),
  getAvailableVoicesAsync: jest.fn(async () => []),
}));
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));

const speech = jest.mocked(Speech);

/** Fake `window.speechSynthesis` whose voices appear after `voiceschanged`. */
function fakeSynth() {
  let voices: { voiceURI: string; name: string; lang: string }[] = [];
  const listeners = new Set<() => void>();
  return {
    getVoices: jest.fn(() => voices),
    addEventListener: jest.fn((_event: string, cb: () => void) => listeners.add(cb)),
    removeEventListener: jest.fn((_event: string, cb: () => void) => listeners.delete(cb)),
    publish(next: typeof voices) {
      voices = next;
      for (const cb of [...listeners]) cb();
    },
  };
}

describe("tts edge cases", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    jest.clearAllMocks();
    resetTtsVoicesCache();
  });

  afterEach(() => jest.useRealTimers());

  it("settles the web voice load once when voices arrive before the timeout", async () => {
    onPlatform({ OS: "web" });
    jest.useFakeTimers();
    const synth = fakeSynth();
    const restore = installBrowser({ window: { speechSynthesis: synth } });
    try {
      const pending = getTtsVoices();
      await Promise.resolve();
      synth.publish([{ voiceURI: "ar", name: "Arabic", lang: "ar-SA" }]);
      await jest.advanceTimersByTimeAsync(1000);

      await expect(pending).resolves.toEqual([
        { identifier: "ar", name: "Arabic", language: "ar-SA" },
      ]);
      expect(synth.removeEventListener).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  });

  it("returns no voices when an installed voice has no language", async () => {
    onPlatform({ OS: "android" });
    speech.getAvailableVoicesAsync.mockResolvedValue([
      { identifier: "x", name: "Broken" } as unknown as Speech.Voice,
    ]);
    await expect(getTtsVoices("en")).resolves.toEqual([]);
  });

  it("reports a throwing speech callback instead of crashing", async () => {
    onPlatform({ OS: "android" });
    const failure = new Error("listener bug");
    speech.speak.mockImplementation((_text, options) => {
      options?.onDone?.();
    });
    await expect(
      speak("Hi", {
        lang: "en",
        onDone: () => {
          throw failure;
        },
      }),
    ).resolves.toBeUndefined();
    expect(captureAppException).toHaveBeenCalledWith(failure, {
      tags: { area: "audio", phase: "tts-callback" },
    });
  });
});
