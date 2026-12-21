/**
 * Shared `@/hooks/use-speech-to-text` mock: a controllable dictation session.
 *
 *   jest.mock("@/hooks/use-speech-to-text", () => require("@/test-support/mocks/speech-to-text").speechToTextMock);
 *   import { mockStt, mockSttOptions, resetSpeechToTextMock } from "@/test-support/mocks/speech-to-text";
 *   beforeEach(resetSpeechToTextMock);
 *
 * Set `mockStt.listening` / `mockStt.activeField` before rendering to show a
 * field mid-dictation; deliver results with `mockSttOptions().onTranscript(…)` /
 * `.onError(kind)` inside `act`.
 */
import type { UseSpeechToTextOptions } from "@/hooks/use-speech-to-text";

export const mockStt = {
  available: true,
  listening: false,
  activeField: null as string | null,
  level: { value: 0 },
  start: jest.fn(async (_field: string, _current: string, _kind: "arabic" | "other") => true),
  stop: jest.fn(),
  abort: jest.fn(),
};

let lastOptions: UseSpeechToTextOptions | null = null;

/** The options the subject last passed to `useSpeechToText` (throws before the first render). */
export function mockSttOptions(): UseSpeechToTextOptions {
  if (!lastOptions) throw new Error("useSpeechToText was never called");
  return lastOptions;
}

export function resetSpeechToTextMock(): void {
  mockStt.available = true;
  mockStt.listening = false;
  mockStt.activeField = null;
  mockStt.start.mockClear();
  mockStt.stop.mockClear();
  mockStt.abort.mockClear();
  lastOptions = null;
}

export const speechToTextMock = {
  __esModule: true,
  useSpeechToText: (options: UseSpeechToTextOptions) => {
    lastOptions = options;
    return mockStt;
  },
};
