import type { UserPreferences } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";

import { PracticeHabitDoneButton } from "@/components/quran/practice-habit-done";
import { PracticeReadingCreditLine } from "@/components/quran/practice-session-summary-credit";
import { PracticeWordRow } from "@/components/quran/practice-word-row";
import type { PracticeAyahText } from "@/hooks/use-practice-ayah-text";
import type { PronunciationCheck } from "@/hooks/use-pronunciation-check";
import { goBackOrReplace } from "@/lib/navigation";
import { openAppSettings } from "@/lib/quran-companion/open-app-settings";
import type { ReadingCreditResult } from "@/lib/quran-companion/reading-credit";
import type { Passage, PracticeSummary } from "@/lib/quran-companion/types";
import { getSurahByNumber } from "@/lib/quran-meta";
import { rememberWordWindows } from "@/lib/quran-pronunciation/flagged-words";
import { INITIAL_CHECK } from "@/lib/quran-pronunciation/session";
import * as summaryModule from "@/lib/quran-pronunciation/summary";
import type { StudyWordVerdict } from "@/lib/quran-pronunciation/types";
import { FASTCONFORMER_ENGINE } from "@/lib/speech/fastconformer";
import * as preferencesStoreModule from "@/stores/preferences-store";
import { ancestorProps } from "@/test-support/fiber";
import { lastProps } from "@/test-support/mock-calls";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import {
  MOCK_INTERACTIVE_TARGET,
  pressWebKey,
  resetWebKeyHandlerMock,
  webKeyHandlerState,
} from "@/test-support/mocks/web-key-handler";
import { usePlatformSwitch } from "@/test-support/platform";
import { resetPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { PronunciationCheckSession } from "./pronunciation-check-session";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/hooks/use-web-key-handler",
  () => require("@/test-support/mocks/web-key-handler").webKeyHandlerMock,
);
jest.mock("@/hooks/use-pronunciation-check", () => ({
  usePronunciationCheck: () => mockCheck,
}));
jest.mock("@/hooks/use-practice-ayah-text", () => ({
  usePracticeAyahText: (...args: unknown[]) => {
    mockAyahTextArgs.push(args);
    return { rows: mockRows, wordsLoading: false, surahWordCounts: null };
  },
}));
jest.mock("@/providers/audio-player-context", () => ({
  useAudioPlayerContext: () =>
    require("@/test-support/mocks/audio-player-provider").mockAudioPlayer,
}));
jest.mock("@/stores/quran-listener-store", () => ({
  useListenerState: () => mockListener,
  quranListenerStore: { getState: () => ({ download: mockDownload }) },
}));
jest.mock("@/stores/pronunciation-calibration-store", () => ({
  usePronunciationCalibration: () => mockDeviceCalibration,
}));
jest.mock("@/stores/quran-companion-prefs-store", () => ({
  useCompanionPrefs: () => mockCompanion,
}));
jest.mock("@/stores/quran-practice-store", () => ({
  quranPracticeStore: { getState: () => ({ addSummary: mockAddSummary }) },
  useLastPracticeCredit: () => mockCredit,
}));
jest.mock("@/lib/settings/reading-display", () => ({
  useReadingDisplay: () => ({ showTranslation: mockShowTranslation, showTransliteration: false }),
}));
jest.mock("@/lib/quran-pronunciation/calibration", () => {
  const actual = jest.requireActual("@/lib/quran-pronunciation/calibration");
  return {
    ...actual,
    PINNED_CALIBRATION: new Proxy(actual.PINNED_CALIBRATION, {
      get: (target, key) => (key === "mode" ? mockMode.value : target[key]),
    }),
  };
});
jest.mock("@/lib/quran-pronunciation/flagged-words", () => ({
  rememberWordWindows: jest.fn(),
  clearWordWindows: jest.fn(),
}));
jest.mock("@/lib/quran-companion/audio/audio-mode", () => ({
  restorePlaybackMode: jest.fn(async () => undefined),
}));
jest.mock("@/lib/quran-companion/open-app-settings", () => ({
  canOpenAppSettings: () => mockCanOpenSettings.value,
  openAppSettings: jest.fn(async () => true),
}));
jest.mock("@/lib/navigation", () => ({ goBackOrReplace: jest.fn() }));
jest.mock("@/components/quran/practice-word-row", () => ({ PracticeWordRow: jest.fn(() => null) }));
jest.mock("@/components/quran/practice-habit-done", () => ({
  PracticeHabitDoneButton: jest.fn(() => null),
}));
jest.mock("@/components/quran/practice-session-summary-credit", () => ({
  PracticeReadingCreditLine: jest.fn(() => null),
}));

type MockCheck = {
  [K in keyof PronunciationCheck]: PronunciationCheck[K];
};

let mockCheck: MockCheck;
let mockRows: Record<number, PracticeAyahText>;
const mockAyahTextArgs: unknown[][] = [];
let mockListener: {
  status: string;
  engine: string | null;
  manifest: null;
  bytesDone: number;
  bytesTotal: number;
  error: null;
};
const mockDownload = jest.fn(async (..._args: unknown[]) => "started");
let mockDeviceCalibration: { offset: number; at: string } | null;
let mockCompanion: { wifiOnlyDownload: boolean; feedCoachingFromAssessment: boolean };
const mockAddSummary = jest.fn(async (_summary: PracticeSummary) => undefined);
let mockCredit: ReadingCreditResult | null;
let mockShowTranslation: boolean;
const mockMode = { value: "skipped-only" as "full" | "skipped-only" };
const mockCanOpenSettings = { value: true };

const SURAH_NAME = getSurahByNumber(1)?.nameTransliteration ?? "";
const PASSAGE: Passage = { surah: 1, ayahStart: 1, ayahEnd: 3 };

function row(ayah: number, overrides: Partial<PracticeAyahText> = {}): PracticeAyahText {
  const words = [`a${ayah}w0`, `a${ayah}w1`, `a${ayah}w2`];
  return {
    ayah,
    arabic: words.join(" "),
    translation: `Translation ${ayah}`,
    transliteration: "",
    words,
    wordAudio: [`https://audio.test/${ayah}/0.mp3`, undefined, undefined],
    fallbackWords: false,
    ...overrides,
  };
}

function makeCheck(overrides: Partial<MockCheck> = {}): MockCheck {
  return {
    available: true,
    state: { ...INITIAL_CHECK },
    live: null,
    level: 0,
    modelStatus: "ready",
    permission: "granted",
    requestPermission: jest.fn(async () => "granted" as const),
    start: jest.fn(async () => "started" as const),
    stop: jest.fn(async () => undefined),
    reset: jest.fn(),
    calibration: null,
    ...overrides,
  };
}

function withState(state: Partial<MockCheck["state"]>, extra: Partial<MockCheck> = {}): void {
  mockCheck = { ...mockCheck, ...extra, state: { ...INITIAL_CHECK, ...state } };
}

const verdict = (index: number, state: StudyWordVerdict["state"]): StudyWordVerdict => ({
  index,
  state,
});

function ui(props: { passage?: Passage; source?: string; habitId?: string } = {}) {
  return (
    <PronunciationCheckSession
      passage={props.passage ?? PASSAGE}
      source={props.source ?? "hub"}
      habitId={props.habitId}
    />
  );
}

async function setup(props: { passage?: Passage; source?: string; habitId?: string } = {}) {
  const view = await renderWithTheme(ui(props));
  return { ...view, rerenderUi: () => view.rerender(ui(props)) };
}

const wordRow = () => lastProps(jest.mocked(PracticeWordRow));
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
/** The legend is hidden from screen readers (the word row announces states). */
const legend = (label: string | RegExp) =>
  screen.queryAllByText(label, { includeHiddenElements: true }).length;
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
/** The `Button` props behind a label — to reach `onPress` even when the button is disabled. */
const buttonProps = (label: string) =>
  ancestorProps<{ disabled?: boolean; onPress?: () => void }>(
    screen.getByText(label),
    (props) => props.label === label && typeof props.onPress === "function",
  );

let announce: jest.SpyInstance;

beforeEach(async () => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetAudioPlayerMock();
  resetWebKeyHandlerMock();
  mockAyahTextArgs.length = 0;
  mockCheck = makeCheck();
  mockRows = { 1: row(1), 2: row(2), 3: row(3) };
  mockListener = {
    status: "ready",
    engine: FASTCONFORMER_ENGINE,
    manifest: null,
    bytesDone: 0,
    bytesTotal: 0,
    error: null,
  };
  mockDeviceCalibration = null;
  mockCompanion = { wifiOnlyDownload: true, feedCoachingFromAssessment: true };
  mockCredit = null;
  mockShowTranslation = true;
  mockMode.value = "skipped-only";
  mockCanOpenSettings.value = true;
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  await resetPreferences();
});

afterEach(() => {
  announce.mockRestore();
});

describe("PronunciationCheckSession — idle", () => {
  it("shows the ayah, its position, the intro, the start action and the teacher footer", async () => {
    await setup();
    expect(screen.getByText(`${SURAH_NAME} 1`)).toBeTruthy();
    expect(screen.getByText("Ayah 1 of 3")).toBeTruthy();
    expect(screen.getByText(/words that seem skipped or unclear are marked/)).toBeTruthy();
    expect(screen.getByText("Start reading")).toBeTruthy();
    expect(screen.getByText("Read one ayah to calibrate for your voice")).toBeTruthy();
    expect(screen.getByText(/qualified teacher/)).toBeTruthy();
    expect(screen.getByText("Translation 1")).toBeTruthy();
    expect(screen.queryByText("Previous ayah")).toBeNull();
    expect(screen.getByText("Next ayah")).toBeTruthy();
    expect(legend("Heard")).toBe(0);
    expect(wordRow()).toMatchObject({
      words: ["a1w0", "a1w1", "a1w2"],
      states: ["idle", "idle", "idle"],
      activeIndex: null,
      pronunciation: [null, null, null],
      pronunciationMode: "skipped-only",
    });
  });

  it("uses the full-mode intro when the pinned calibration passed the gate", async () => {
    mockMode.value = "full";
    await setup();
    expect(screen.getByText(/Each word is checked as you read it/)).toBeTruthy();
    expect(wordRow().pronunciationMode).toBe("full");
  });

  it("has no position subtitle or next action for a one-ayah passage", async () => {
    await setup({ passage: { surah: 1, ayahStart: 2, ayahEnd: 2 } });
    expect(screen.getByText(`${SURAH_NAME} 2`)).toBeTruthy();
    expect(screen.queryByText(/Ayah \d of/)).toBeNull();
    expect(screen.queryByText("Next ayah")).toBeNull();
  });

  it("falls back to the surah number and the first ayah when the passage is empty", async () => {
    mockRows = {};
    await setup({ passage: { surah: 999, ayahStart: 5, ayahEnd: 4 } });
    expect(screen.getByText("999 5")).toBeTruthy();
    expect(screen.getByText("Loading the ayah…")).toBeTruthy();
  });

  it("hides the translation when the reading display turns it off", async () => {
    mockShowTranslation = false;
    await setup();
    expect(screen.queryByText("Translation 1")).toBeNull();
  });

  it("hides the translation line when the ayah has none", async () => {
    mockRows = { ...mockRows, 1: row(1, { translation: "" }) };
    await setup();
    expect(screen.queryByText("Translation 1")).toBeNull();
  });

  it.each([
    [{ translationLocale: "ur", locale: "ar" }, "ur"],
    [{ translationLocale: "", locale: "ar" }, "ar"],
    [{ translationLocale: "", locale: "" }, "en"],
  ] as const)("loads ayah text in the right language (%o)", async (prefs, language) => {
    // The translation line resolves a font per UI locale; keep it out for the unset-locale row.
    mockShowTranslation = false;
    const real = preferencesStoreModule.usePreferences;
    const spy = jest
      .spyOn(preferencesStoreModule, "usePreferences")
      .mockImplementation(() => ({ ...real(), ...(prefs as unknown as Partial<UserPreferences>) }));
    try {
      await setup();
      expect(mockAyahTextArgs.at(-1)).toEqual([1, [1, 2, 3], language]);
    } finally {
      spy.mockRestore();
    }
  });

  it("shows a loading line while the ayah text is missing and never starts a take", async () => {
    mockRows = {};
    await setup();
    expect(screen.getByText("Loading the ayah…")).toBeTruthy();
    expect(jest.mocked(PracticeWordRow)).not.toHaveBeenCalled();
    await press("Read one ayah to calibrate for your voice");
    expect(mockCheck.start).not.toHaveBeenCalled();
    expect(mockCheck.reset).not.toHaveBeenCalled();
  });

  it("offers to calibrate again once this device has a calibration", async () => {
    mockDeviceCalibration = { offset: 0.2, at: "2026-11-01T00:00:00.000Z" };
    await setup();
    expect(screen.getByText("Calibrate again")).toBeTruthy();
  });
});

describe("PronunciationCheckSession — taking a reading", () => {
  it("starts a take of the ayah on screen", async () => {
    await setup();
    await press("Start reading");
    expect(mockCheck.reset).toHaveBeenCalled();
    expect(mockCheck.start).toHaveBeenCalledWith(
      { surah: 1, ayah: 1, arabic: "a1w0 a1w1 a1w2", words: ["a1w0", "a1w1", "a1w2"] },
      { calibrate: false },
    );
  });

  it("asks for the microphone and starts again once it is granted", async () => {
    mockCheck = makeCheck({ start: jest.fn(async () => "needs-permission" as const) });
    await setup();
    await press("Start reading");
    expect(mockCheck.requestPermission).toHaveBeenCalled();
    expect(mockCheck.start).toHaveBeenCalledTimes(2);
  });

  it("does not start again when the microphone is refused", async () => {
    mockCheck = makeCheck({
      start: jest.fn(async () => "needs-permission" as const),
      requestPermission: jest.fn(async () => "denied" as const),
    });
    await setup();
    await press("Start reading");
    expect(mockCheck.start).toHaveBeenCalledTimes(1);
  });

  it("starts a calibration read and shows the calibration intro", async () => {
    await setup();
    await press("Read one ayah to calibrate for your voice");
    expect(mockCheck.start).toHaveBeenCalledWith(expect.anything(), { calibrate: true });
    expect(screen.getByText(/^Calibrating: read this ayah/)).toBeTruthy();
    expect(wordRow().pronunciation).toBeUndefined();
  });

  it("moves between ayahs and resets the take", async () => {
    await setup();
    await press("Next ayah");
    expect(screen.getByText(`${SURAH_NAME} 2`)).toBeTruthy();
    expect(screen.getByText("Ayah 2 of 3")).toBeTruthy();
    expect(mockCheck.reset).toHaveBeenCalledTimes(1);
    await press("Previous ayah");
    expect(screen.getByText(`${SURAH_NAME} 1`)).toBeTruthy();
  });

  it("plays the reciter's ayah from Hear", async () => {
    await setup();
    await press("Hear");
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "1:1", title: SURAH_NAME })],
      0,
    );
  });

  it("plays a word's own audio when the row has it", async () => {
    await setup();
    await act(async () => wordRow().onWordPress?.(0));
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [
        {
          id: "word:1:1:0",
          title: SURAH_NAME,
          subtitle: "a1w0",
          uri: "https://audio.test/1/0.mp3",
        },
      ],
      0,
    );
  });

  it("falls back to the whole ayah when the word has no audio", async () => {
    await setup();
    await act(async () => wordRow().onWordPress?.(1));
    expect(mockAudioPlayer.play).toHaveBeenCalledWith([expect.objectContaining({ id: "1:1" })], 0);
  });

  it("plays word audio with an empty subtitle when the word text is missing", async () => {
    mockRows = {
      ...mockRows,
      1: row(1, { wordAudio: [undefined, undefined, undefined, "x.mp3"] }),
    };
    await setup();
    await act(async () => wordRow().onWordPress?.(3));
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "word:1:1:3", subtitle: "", uri: "x.mp3" })],
      0,
    );
  });

  it("leaves when finishing with nothing checked", async () => {
    await setup();
    await press("Finish and see summary");
    expect(goBackOrReplace).toHaveBeenCalledWith(mockRouter, "/quran/practice");
    expect(mockAddSummary).not.toHaveBeenCalled();
  });

  it("goes back to the surah when opened from the reader", async () => {
    await setup({ source: "reader" });
    await press("Finish and see summary");
    expect(goBackOrReplace).toHaveBeenCalledWith(mockRouter, "/quran/1");
  });
});

describe("PronunciationCheckSession — live states", () => {
  it("follows the reader word by word while listening", async () => {
    withState(
      { status: "listening" },
      {
        level: 0.5,
        live: { verdicts: [verdict(0, "clear")], cursor: 1, done: 1, lost: false },
      },
    );
    await setup();
    expect(screen.getByText("Listening — read at your own pace")).toBeTruthy();
    expect(screen.getByText("Word 2 of 3")).toBeTruthy();
    expect(screen.getByLabelText("Words read so far")).toBeTruthy();
    expect(screen.getByText(/Pause at the end of the ayah to finish/)).toBeTruthy();
    expect(screen.queryByText("Hear")).toBeNull();
    expect(screen.queryByText(/Can't find this ayah's words/)).toBeNull();
    expect(wordRow()).toMatchObject({
      states: ["idle", "idle", "upcoming"],
      activeIndex: 1,
      pronunciation: ["clear", null, null],
    });
    // While live, unreached words are not counted as "not yet".
    expect(legend("Heard")).toBe(1);
    expect(legend("not yet")).toBe(0);
    await press("Done");
    expect(mockCheck.stop).toHaveBeenCalled();
  });

  it("does not play word audio while a take is running", async () => {
    withState({ status: "listening" });
    await setup();
    await act(async () => wordRow().onWordPress?.(0));
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
  });

  it("keeps Hear, ayah moves and Finish inert while the listener gets ready", async () => {
    withState({ status: "result", verdicts: [verdict(0, "clear")] });
    const { rerenderUi } = await setup();
    await press("Next ayah");
    withState({ status: "preparing" });
    await rerenderUi();
    await press("Hear");
    await press("Previous ayah");
    await press("Next ayah");
    await press("Finish and see summary");
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    expect(screen.getByText(`${SURAH_NAME} 2`)).toBeTruthy();
    expect(mockAddSummary).not.toHaveBeenCalled();
    expect(goBackOrReplace).not.toHaveBeenCalled();
  });

  it("guards Hear, ayah moves and Finish even if a disabled button's handler fires", async () => {
    const { rerenderUi } = await setup();
    await press("Next ayah");
    withState({ status: "preparing" });
    await rerenderUi();
    for (const label of ["Hear", "Previous ayah", "Next ayah", "Finish and see summary"]) {
      const props = buttonProps(label);
      expect(props.disabled).toBe(true);
      await act(async () => props.onPress?.());
    }
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    expect(screen.getByText(`${SURAH_NAME} 2`)).toBeTruthy();
    // Only the first move reset the take; the guarded ones did nothing.
    expect(mockCheck.reset).toHaveBeenCalledTimes(1);
    expect(goBackOrReplace).not.toHaveBeenCalled();
    expect(mockAddSummary).not.toHaveBeenCalled();
  });

  it("warns when the ayah's words cannot be found", async () => {
    withState({ status: "listening" }, { live: { verdicts: [], cursor: 0, done: 0, lost: true } });
    await setup();
    expect(screen.getByText(/Can't find this ayah's words yet/)).toBeTruthy();
  });

  it("has no active word once the cursor passes the last word", async () => {
    withState(
      { status: "listening" },
      {
        live: {
          verdicts: [verdict(0, "clear"), verdict(1, "clear"), verdict(2, "clear")],
          cursor: 3,
          done: 3,
          lost: false,
        },
      },
    );
    await setup();
    expect(wordRow().activeIndex).toBeNull();
    expect(screen.getByText("Word 3 of 3")).toBeTruthy();
  });

  it("shows no live progress while listening before any live view", async () => {
    withState({ status: "listening" });
    await setup();
    expect(screen.queryByText(/^Word \d of/)).toBeNull();
    expect(wordRow().states).toEqual(["idle", "idle", "idle"]);
  });

  it("shows no word progress for a row without words", async () => {
    mockRows = { ...mockRows, 1: row(1, { words: [], wordAudio: [] }) };
    withState({ status: "listening" }, { live: { verdicts: [], cursor: 0, done: 0, lost: false } });
    await setup();
    expect(screen.getByText("Listening — read at your own pace")).toBeTruthy();
    expect(screen.queryByText(/^Word \d of/)).toBeNull();
    expect(screen.queryByLabelText("Words read so far")).toBeNull();
  });

  it.each([
    [{ status: "preparing" as const }, "Getting the listener ready…"],
    [
      { status: "assessing" as const, auto: true },
      "You reached the end — checking the whole ayah…",
    ],
    [{ status: "assessing" as const, auto: false }, "Checking the whole ayah…"],
  ])("shows what the check is doing (%o)", async (state, line) => {
    withState(state);
    await setup();
    expect(screen.getByText(line)).toBeTruthy();
  });

  it("keeps the live marks through the final pass without counting the current word", async () => {
    withState(
      { status: "assessing" },
      { live: { verdicts: [verdict(0, "clear")], cursor: 1, done: 1, lost: false } },
    );
    await setup();
    expect(screen.getByText("Word 1 of 3")).toBeTruthy();
    expect(wordRow().pronunciation).toEqual(["clear", null, null]);
  });
});

describe("PronunciationCheckSession — results", () => {
  it("shows the words to listen to again and remembers their windows", async () => {
    const verdicts = [verdict(0, "clear"), verdict(1, "listen-again"), verdict(2, "not-sure")];
    withState({ status: "result", verdicts });
    await setup();
    expect(screen.getByText("1 word to listen to again")).toBeTruthy();
    expect(screen.getByText(/These words seemed skipped or unclear/)).toBeTruthy();
    expect(screen.getByText(/Words marked Not sure couldn't be judged/)).toBeTruthy();
    expect(legend("Heard")).toBe(1);
    expect(legend("Skipped or unclear")).toBe(1);
    expect(legend("Not sure")).toBe(1);
    expect(legend("not yet")).toBe(0);
    expect(rememberWordWindows).toHaveBeenCalledWith(1, 1, verdicts);
    expect(announce).toHaveBeenCalledWith("1 word to listen to again");
    // Flagged: reading again stays the main action, and the ghost Next stays.
    expect(screen.getByText("Read again")).toBeTruthy();
    expect(screen.getAllByText("Next ayah")).toHaveLength(1);
    await pressLabel("a1w1, tap to hear the reciter");
    expect(mockAudioPlayer.play).toHaveBeenCalledWith([expect.objectContaining({ id: "1:1" })], 0);
  });

  it("uses the full-mode labels and hint", async () => {
    mockMode.value = "full";
    withState({ status: "result", verdicts: [verdict(0, "clear"), verdict(1, "listen-again")] });
    await setup();
    expect(legend("Clear")).toBe(1);
    expect(legend("Listen again")).toBe(1);
    expect(screen.getByText(/These words didn't come through clearly/)).toBeTruthy();
  });

  it("offers the next ayah first after a clean ayah", async () => {
    withState({
      status: "result",
      verdicts: [verdict(0, "clear"), verdict(1, "clear"), verdict(2, "clear")],
    });
    await setup();
    expect(screen.getByText("Nothing to listen to again in this ayah")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Reading checked");
    expect(screen.getAllByText("Next ayah")).toHaveLength(1);
    await press("Read again");
    expect(mockCheck.start).toHaveBeenCalledWith(expect.anything(), { calibrate: false });
    await press("Next ayah");
    expect(screen.getByText(`${SURAH_NAME} 2`)).toBeTruthy();
  });

  it("dims the words a part-way take never reached", async () => {
    withState({ status: "result", partial: true, verdicts: [verdict(0, "clear")] });
    await setup();
    expect(screen.getByText("You stopped at word 1 of 3")).toBeTruthy();
    expect(screen.getByText(/Words you didn't reach stay gray/)).toBeTruthy();
    expect(legend("not yet")).toBe(1);
    expect(legend("2")).toBe(1);
    expect(wordRow().states).toEqual(["idle", "upcoming", "upcoming"]);
  });

  it("has its own heading when most words were unclear", async () => {
    withState({
      status: "result",
      mostlyUnclear: true,
      verdicts: [verdict(0, "listen-again"), verdict(1, "listen-again"), verdict(2, "clear")],
    });
    await setup();
    expect(screen.getByText("Most words were hard to hear")).toBeTruthy();
    expect(screen.getByText(/Read the ayah again a little slower/)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("2 words to listen to again");
  });

  it("keeps an ayah's marks after the check is reset", async () => {
    const verdicts = [verdict(0, "listen-again")];
    withState({ status: "result", verdicts });
    const { rerenderUi } = await setup();
    withState({ status: "idle" });
    await rerenderUi();
    expect(wordRow().pronunciation).toEqual(["listen-again", null, null]);
    expect(wordRow().states).toEqual(["idle", "upcoming", "upcoming"]);
    expect(screen.getByText("Start reading")).toBeTruthy();
  });

  it("shows word chips even while the ayah text is missing", async () => {
    mockRows = {};
    withState({ status: "result", verdicts: [verdict(0, "listen-again")] });
    await setup();
    expect(screen.getByText("Loading the ayah…")).toBeTruthy();
    expect(screen.getByText("1 word to listen to again")).toBeTruthy();
    await pressLabel(", tap to hear the reciter");
    expect(mockAudioPlayer.play).toHaveBeenCalledWith([expect.objectContaining({ id: "1:1" })], 0);
  });

  it("never keeps or shows a calibration read as a result", async () => {
    const { rerenderUi } = await setup();
    await press("Read one ayah to calibrate for your voice");
    withState(
      { status: "result", verdicts: [verdict(0, "listen-again")] },
      { calibration: "saved" },
    );
    await rerenderUi();
    expect(
      screen.getByText("Calibrated for this device. Your next checks will use it."),
    ).toBeTruthy();
    expect(screen.queryByText("1 word to listen to again")).toBeNull();
    expect(legend("Skipped or unclear")).toBe(0);
    expect(rememberWordWindows).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
  });
});

describe("PronunciationCheckSession — no fit and errors", () => {
  it("marks every word unheard when none of the ayah was heard", async () => {
    withState({ status: "no-fit", noFit: "not-heard" });
    await setup();
    expect(screen.getByText(/None of this ayah's words were heard/)).toBeTruthy();
    expect(wordRow().pronunciation).toEqual(["listen-again", "listen-again", "listen-again"]);
    expect(legend("3")).toBe(1);
  });

  it("explains other no-fit reasons without marking words", async () => {
    withState({ status: "no-fit", noFit: "too-short" });
    await setup();
    expect(screen.getByText(/That was too short to follow/)).toBeTruthy();
    expect(wordRow().pronunciation).toEqual([null, null, null]);
    expect(legend("Heard")).toBe(0);
  });

  it("falls back to the different-passage copy without a reason", async () => {
    withState({ status: "no-fit", noFit: null });
    await setup();
    expect(screen.getByText(/Couldn't follow this ayah. Make sure/)).toBeTruthy();
  });

  it("does not mark words unheard during a calibration read", async () => {
    const { rerenderUi } = await setup();
    await press("Read one ayah to calibrate for your voice");
    withState({ status: "no-fit", noFit: "not-heard" });
    await rerenderUi();
    expect(legend("Heard")).toBe(0);
    expect(screen.getByText(/None of this ayah's words were heard/)).toBeTruthy();
  });

  it("shows the error copy", async () => {
    withState({ status: "error", error: "no-connection" });
    await setup();
    expect(screen.getByText("No connection")).toBeTruthy();
  });

  it("shows no error callout without an error code", async () => {
    withState({ status: "error", error: null });
    await setup();
    expect(screen.queryByText("No connection")).toBeNull();
    expect(screen.getByText("Read again")).toBeTruthy();
  });
});

describe("PronunciationCheckSession — listener and microphone", () => {
  it("says when checks are unavailable on this device", async () => {
    mockCheck = makeCheck({ available: false });
    await setup();
    expect(screen.getByText("Pronunciation checks aren't available on this device.")).toBeTruthy();
    expect(screen.queryByText("Start reading")).toBeNull();
  });

  it("downloads the listener, then offers mobile data when Wi-Fi is required", async () => {
    mockCheck = makeCheck({ modelStatus: "missing" });
    mockDownload.mockResolvedValueOnce("needs-cellular-confirm");
    await setup();
    expect(screen.getByText("Download the listener")).toBeTruthy();
    expect(screen.getByText(/on-device listener \(about \d+ MB/)).toBeTruthy();
    expect(screen.queryByText("Download on mobile data")).toBeNull();
    await press(/^Download \(\d+ MB\)$/);
    expect(mockDownload).toHaveBeenCalledWith(FASTCONFORMER_ENGINE, {
      wifiOnly: true,
      allowCellular: false,
    });
    await press("Download on mobile data");
    expect(mockDownload).toHaveBeenLastCalledWith(FASTCONFORMER_ENGINE, {
      wifiOnly: true,
      allowCellular: true,
    });
    expect(screen.queryByText("Download on mobile data")).toBeNull();
  });

  it("explains that another listener is installed", async () => {
    mockCheck = makeCheck({ modelStatus: "other-engine" });
    await setup();
    expect(screen.getByText(/need the FastConformer listener/)).toBeTruthy();
  });

  it("shows download progress", async () => {
    mockCheck = makeCheck({ modelStatus: "downloading" });
    mockListener = { ...mockListener, status: "downloading", bytesDone: 50, bytesTotal: 100 };
    await setup();
    expect(screen.getByText("Downloading… 50%")).toBeTruthy();
    expect(screen.getByLabelText("Model download")).toBeTruthy();
    expect(screen.queryByText(/^Download \(/)).toBeNull();
  });

  it("offers no download where the listener is unsupported", async () => {
    mockCheck = makeCheck({ modelStatus: "unsupported" });
    await setup();
    expect(screen.getByText("Download the listener")).toBeTruthy();
    expect(screen.queryByText(/^Download \(/)).toBeNull();
  });

  it("blocks on a denied microphone with a way to Settings", async () => {
    mockCheck = makeCheck({ permission: "denied" });
    await setup();
    expect(screen.getByText(/The microphone is off for this app/)).toBeTruthy();
    expect(screen.queryByText("Start reading")).toBeNull();
    await press("Open Settings");
    expect(openAppSettings).toHaveBeenCalled();
  });

  it("has no Settings action where the OS settings cannot be opened", async () => {
    mockCanOpenSettings.value = false;
    mockCheck = makeCheck({ permission: "denied" });
    await setup();
    expect(screen.getByText(/The microphone is off for this app/)).toBeTruthy();
    expect(screen.queryByText("Open Settings")).toBeNull();
  });
});

describe("PronunciationCheckSession — summary", () => {
  async function finishWith(verdicts: StudyWordVerdict[], props: { habitId?: string } = {}) {
    withState({ status: "result", verdicts });
    await setup(props);
    await press("Finish and see summary");
  }

  it("saves the session and lists the words to listen to again", async () => {
    await finishWith([verdict(0, "clear"), verdict(1, "listen-again")], { habitId: "habit-1" });
    const saved = mockAddSummary.mock.calls[0]?.[0];
    expect(saved).toMatchObject({
      surah: 1,
      ayahStart: 1,
      ayahEnd: 3,
      notReached: 7,
      pronunciation: {
        words: [
          { surah: 1, ayah: 1, word: 0, state: "clear" },
          { surah: 1, ayah: 1, word: 1, state: "listen-again" },
        ],
      },
    });
    expect(screen.getByText("Your reading")).toBeTruthy();
    expect(screen.getByText("Words to listen to again")).toBeTruthy();
    expect(screen.getByText("a1w1")).toBeTruthy();
    expect(screen.getByText("Ayah 1")).toBeTruthy();
    expect(screen.getByText(/will be used as examples in your tajweed coaching/)).toBeTruthy();
    expect(lastProps(jest.mocked(PracticeHabitDoneButton))).toEqual({
      habitId: "habit-1",
      summary: saved,
    });
    expect(PracticeReadingCreditLine).not.toHaveBeenCalled();
    await press("Done");
    expect(goBackOrReplace).toHaveBeenCalledWith(mockRouter, "/quran/practice");
  });

  it("counts the words of ayahs whose text never loaded as zero", async () => {
    mockRows = { 1: row(1), 2: row(2) };
    await finishWith([verdict(0, "clear")]);
    expect(mockAddSummary.mock.calls[0]?.[0]).toMatchObject({ matched: 1, notReached: 5 });
  });

  it("says coaching is off when the setting is off", async () => {
    mockCompanion = { ...mockCompanion, feedCoachingFromAssessment: false };
    await finishWith([verdict(1, "listen-again")]);
    expect(screen.getByText(/Adding these words to tajweed coaching is off/)).toBeTruthy();
  });

  it("says nothing was flagged after clean ayahs", async () => {
    await finishWith([verdict(0, "clear")]);
    expect(screen.getByText("No words to listen to again this time.")).toBeTruthy();
    expect(screen.queryByText(/tajweed coaching/)).toBeNull();
  });

  it.each([
    ["today's reading", { sessionId: "s", ayahs: 2, khatm: null }],
    ["a khatm plan", { sessionId: "s", ayahs: 0, khatm: { added: 1, unit: "ayah", percent: 3 } }],
  ] as const)("shows the reading credit when it added to %s", async (_label, credit) => {
    mockCredit = credit as ReadingCreditResult;
    await finishWith([verdict(0, "clear")]);
    expect(lastProps(jest.mocked(PracticeReadingCreditLine)).credit).toBe(credit);
    await act(async () => lastProps(jest.mocked(PracticeReadingCreditLine)).onOpen?.());
    expect(mockRouter.push).toHaveBeenCalledWith("/quran/khatm");
  });

  it.each([
    ["no khatm plan", { sessionId: "s", ayahs: 0, khatm: null }],
    [
      "an already-counted khatm",
      { sessionId: "s", ayahs: 0, khatm: { added: 0, unit: "ayah", percent: 3 } },
    ],
  ] as const)("hides the reading credit when nothing was added (%s)", async (_label, credit) => {
    mockCredit = credit as ReadingCreditResult;
    await finishWith([verdict(0, "clear")]);
    expect(screen.getByText("Your reading")).toBeTruthy();
    expect(PracticeReadingCreditLine).not.toHaveBeenCalled();
  });

  it("treats a summary without word states as nothing flagged", async () => {
    const spy = jest
      .spyOn(summaryModule, "buildPronunciationSummary")
      .mockImplementation((input) => ({
        id: input.id,
        mode: "follow",
        surah: 1,
        ayahStart: 1,
        ayahEnd: 3,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        durationMs: 0,
        engine: "tilawa-fastconformer",
        engineVersion: input.engineVersion,
        matched: 0,
        uncertain: 0,
        confirmedMismatch: 0,
        corrected: 0,
        notReached: 0,
        weakAyahs: [],
        mismatchesUnconfirmed: true,
      }));
    try {
      await finishWith([verdict(0, "listen-again")]);
      expect(screen.getByText("No words to listen to again this time.")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("lists a flagged word of an ayah whose text is not loaded", async () => {
    const build = summaryModule.buildPronunciationSummary;
    const spy = jest
      .spyOn(summaryModule, "buildPronunciationSummary")
      .mockImplementation((input) => ({
        ...build(input),
        pronunciation: { words: [{ surah: 1, ayah: 7, word: 0, state: "listen-again" }] },
      }));
    try {
      await finishWith([verdict(0, "listen-again")]);
      expect(screen.getByText("Words to listen to again")).toBeTruthy();
      expect(screen.getByText("Ayah 7")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("PronunciationCheckSession — desktop keys", () => {
  const onPlatform = usePlatformSwitch();

  it("is only wired on web", async () => {
    onPlatform({ OS: "ios" });
    await setup();
    expect(webKeyHandlerState.enabled).toBe(false);
  });

  it("starts a take with Space", async () => {
    onPlatform({ OS: "web" });
    await setup();
    expect(webKeyHandlerState.enabled).toBe(true);
    expect(await pressWebKey(" ")).toBe(true);
    expect(mockCheck.start).toHaveBeenCalledWith(expect.anything(), { calibrate: false });
  });

  it("leaves Space to a focused button", async () => {
    onPlatform({ OS: "web" });
    await setup();
    expect(await pressWebKey(" ", MOCK_INTERACTIVE_TARGET)).toBeUndefined();
    expect(mockCheck.start).not.toHaveBeenCalled();
  });

  it("finishes the take with Space while listening", async () => {
    onPlatform({ OS: "web" });
    withState({ status: "listening" });
    await setup();
    expect(await pressWebKey(" ")).toBe(true);
    expect(mockCheck.stop).toHaveBeenCalled();
  });

  it("swallows Space while the listener is getting ready", async () => {
    onPlatform({ OS: "web" });
    withState({ status: "preparing" });
    await setup();
    expect(await pressWebKey(" ")).toBe(true);
    expect(mockCheck.start).not.toHaveBeenCalled();
    expect(mockCheck.stop).not.toHaveBeenCalled();
  });

  it.each([
    ["the listener is missing", { modelStatus: "missing" as const }],
    ["the microphone is denied", { permission: "denied" as const }],
  ])("ignores Space when %s", async (_label, overrides) => {
    onPlatform({ OS: "web" });
    mockCheck = makeCheck(overrides);
    await setup();
    expect(await pressWebKey(" ")).toBeUndefined();
    expect(mockCheck.start).not.toHaveBeenCalled();
  });

  it("moves between ayahs with the arrow keys", async () => {
    onPlatform({ OS: "web" });
    await setup();
    expect(await pressWebKey("ArrowRight")).toBe(true);
    expect(screen.getByText(`${SURAH_NAME} 2`)).toBeTruthy();
    expect(await pressWebKey("ArrowLeft")).toBe(true);
    expect(screen.getByText(`${SURAH_NAME} 1`)).toBeTruthy();
  });

  it("ignores other keys", async () => {
    onPlatform({ OS: "web" });
    await setup();
    expect(await pressWebKey("a")).toBeUndefined();
  });

  it("is switched off on the summary", async () => {
    onPlatform({ OS: "web" });
    withState({ status: "result", verdicts: [verdict(0, "clear")] });
    await setup();
    await press("Finish and see summary");
    expect(screen.getByText("Your reading")).toBeTruthy();
    expect(webKeyHandlerState.enabled).toBe(false);
  });
});
