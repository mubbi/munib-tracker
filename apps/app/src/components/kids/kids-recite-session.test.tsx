import { getLocalDateString } from "@munib-tracker/shared/utils";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { KidsReciteSession } from "@/components/kids/kids-recite-session";
import type { UsePracticeSessionResult } from "@/hooks/use-practice-session";
import i18n from "@/i18n";
import { DEFAULT_COMPANION_PREFS } from "@/lib/quran-companion/prefs";
import { createAyahState, createSessionState } from "@/lib/quran-companion/reduce-session";
import type { WordState } from "@/lib/quran-companion/types";
import { quranCompanionPrefsStore } from "@/stores/quran-companion-prefs-store";
import { quranListenerStore } from "@/stores/quran-listener-store";
import { quranPracticeStore } from "@/stores/quran-practice-store";
import { quranReadingLogStore } from "@/stores/quran-reading-log-store";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => true }));
jest.mock("@/hooks/use-practice-session", () => ({
  usePracticeSession: (args: unknown) => {
    mockSessionCalls.push(args);
    return mockSession;
  },
}));
jest.mock("@/lib/quran-companion/open-app-settings", () => ({
  canOpenAppSettings: jest.fn(() => false),
  openAppSettings: jest.fn(async () => true),
}));

const appSettings = jest.requireMock("@/lib/quran-companion/open-app-settings") as {
  canOpenAppSettings: jest.Mock;
  openAppSettings: jest.Mock;
};

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);
const WORDS = ["قُلْ", "هُوَ", "ٱللَّهُ", "أَحَدٌ"];
const PASSAGE = { surah: 112, ayahStart: 1, ayahEnd: 2 };

let mockSession: UsePracticeSessionResult;
const mockSessionCalls: unknown[] = [];

function sessionWith({
  index = 0,
  states,
  settled = false,
  mic = "idle",
  engineStatus = "ready",
}: {
  index?: number;
  states?: WordState[];
  settled?: boolean;
  mic?: UsePracticeSessionResult["mic"];
  engineStatus?: UsePracticeSessionResult["engineStatus"];
}): UsePracticeSessionResult {
  const ayahs = [1, 2];
  const ayah = ayahs[index] ?? 1;
  const base = createAyahState(ayah, WORDS, { engineToStudy: [], studyToEngine: [] });
  const ayahState = states ? { ...base, states, takes: 1, reached: true } : base;
  const row = {
    ayah,
    arabic: WORDS.join(" "),
    translation: "",
    transliteration: "",
    words: WORDS,
    wordAudio: [],
    fallbackWords: false,
  };
  return {
    passage: PASSAGE,
    displayMode: "follow",
    ayahs,
    index,
    ayah,
    row,
    rows: { [ayah]: row },
    surahWordCounts: null,
    hiddenOf: () => new Set(),
    wordsLoading: false,
    session: { ...createSessionState(), ayahs: { [ayah]: ayahState } },
    engineStatus,
    engineError: null,
    confirmsMismatches: true,
    mic,
    micPermission: "granted",
    settledAyahs: settled ? new Set([ayah]) : new Set(),
    hidden: new Set(),
    hearWordIndex: null,
    isHearing: false,
    tryAgain: [],
    toggleMic: jest.fn(async () => {}),
    hear: jest.fn(async () => {}),
    hearWord: jest.fn(async () => {}),
    revealNext: jest.fn(),
    revealAll: jest.fn(),
    retry: jest.fn(),
    next: jest.fn(),
    previous: jest.fn(),
    goTo: jest.fn(),
    finish: jest.fn(),
  };
}

const renderSession = () =>
  renderWithTheme(
    <KidsReciteSession passage={PASSAGE} onAgain={jest.fn()} onAnother={jest.fn()} />,
  );

describe("KidsReciteSession", () => {
  it("starts listening from the big button", async () => {
    mockSession = sessionWith({});
    await renderSession();
    await fireEvent.press(screen.getByLabelText(t("kids.recite.start")));
    expect(mockSession.toggleMic).toHaveBeenCalled();
  });

  it("gently asks to try skipped words again, with Listen and Try again — no score", async () => {
    mockSession = sessionWith({
      settled: true,
      states: ["matched", "confirmedMismatch", "matched", "upcoming"],
    });
    await renderSession();
    expect(screen.getByText(t("kids.recite.tryWordsTitle"))).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(t("kids.recite.hearWordA11y", { word: WORDS[1] })));
    expect(mockSession.hearWord).toHaveBeenCalledWith(1);
    await fireEvent.press(screen.getByText(t("kids.recite.tryAgain")));
    expect(mockSession.retry).toHaveBeenCalled();
    expect(mockSession.toggleMic).toHaveBeenCalled();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("cheers a clean ayah and moves on", async () => {
    mockSession = sessionWith({
      settled: true,
      states: ["matched", "matched", "matched", "matched"],
    });
    await renderSession();
    expect(screen.getByText(t("kids.recite.wellDone"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("kids.recite.nextAyah")));
    expect(mockSession.next).toHaveBeenCalled();
  });

  it("celebrates once the last ayah is recited", async () => {
    mockSession = sessionWith({
      index: 1,
      settled: true,
      states: ["matched", "corrected", "matched", "matched"],
    });
    await renderSession();
    expect(screen.getByText(t("kids.recite.doneTitle"))).toBeTruthy();
    expect(screen.getByText(t("kids.recite.another"))).toBeTruthy();
  });

  it("falls back to listen-and-read when the listener is not available", async () => {
    mockSession = sessionWith({ engineStatus: "listen-only" });
    await renderSession();
    expect(screen.getByText(t("kids.recite.listenOnly"))).toBeTruthy();
    expect(screen.queryByLabelText(t("kids.recite.start"))).toBeNull();
    await fireEvent.press(screen.getByText(t("kids.recite.listen")));
    expect(mockSession.hear).toHaveBeenCalled();
  });

  describe("daily reading log (D73)", () => {
    const today = () => quranReadingLogStore.getState().log[getLocalDateString()];

    beforeEach(() => {
      quranReadingLogStore.setState({ log: {}, isReady: true });
      quranCompanionPrefsStore.setState({ prefs: { ...DEFAULT_COMPANION_PREFS }, isReady: true });
    });

    it("adds a heard ayah once per kids session — never khatm or practice history", async () => {
      const historyBefore = quranPracticeStore.getState().history;
      mockSession = sessionWith({
        settled: true,
        states: ["matched", "matched", "corrected", "upcoming"], // 3/4 heard
      });
      const view = await renderSession();
      await waitFor(() => expect(today()).toEqual({ seconds: 0, ayahs: 1, pages: 0 }));
      // A re-render with a fresh session object doesn't log it again.
      mockSession = { ...mockSession, session: { ...mockSession.session } };
      await view.rerender(
        <KidsReciteSession passage={PASSAGE} onAgain={jest.fn()} onAnother={jest.fn()} />,
      );
      expect(today()?.ayahs).toBe(1);
      expect(quranPracticeStore.getState().history).toBe(historyBefore);
    });

    it("skips an ayah under two thirds heard", async () => {
      mockSession = sessionWith({
        settled: true,
        states: ["matched", "confirmedMismatch", "upcoming", "upcoming"],
      });
      await renderSession();
      expect(today()).toBeUndefined();
    });

    it("logs nothing while listen-only or with the setting off", async () => {
      mockSession = {
        ...sessionWith({ settled: true, states: ["matched", "matched", "matched", "matched"] }),
        engineStatus: "listen-only",
      };
      await renderSession();
      expect(today()).toBeUndefined();

      // The listen-only session is still mounted and subscribed to these prefs.
      await act(async () => {
        quranCompanionPrefsStore.setState({
          prefs: { ...DEFAULT_COMPANION_PREFS, logToReadingLog: false },
          isReady: true,
        });
      });
      mockSession = sessionWith({
        settled: true,
        states: ["matched", "matched", "matched", "matched"],
      });
      await renderSession();
      expect(today()).toBeUndefined();
    });
  });
});

describe("KidsReciteSession states", () => {
  beforeEach(() => {
    appSettings.canOpenAppSettings.mockReset().mockReturnValue(false);
    appSettings.openAppSettings.mockClear();
  });

  it("shows the loading line until the ayah row arrives, with no word state yet", async () => {
    mockSession = { ...sessionWith({}), row: null, session: createSessionState() };
    await renderSession();
    expect(screen.getByText(t("kids.recite.loading"))).toBeTruthy();
    expect(screen.getByLabelText(t("kids.recite.ayahOf", { n: 1, total: 2 }))).toBeTruthy();
  });

  it("reads the row's own words when the session has no state for the ayah yet", async () => {
    const base = sessionWith({ mic: "listening" });
    mockSession = {
      ...base,
      session: createSessionState(),
      row: base.row ? { ...base.row, translation: "Say: He is Allah, the One" } : null,
    };
    await renderSession();
    expect(screen.getByText(WORDS[0])).toBeTruthy();
    expect(screen.getByText("Say: He is Allah, the One")).toBeTruthy();
    expect(screen.getByText(t("kids.recite.listening"))).toBeTruthy();
    expect(screen.getByLabelText(t("kids.recite.stop"))).toBeTruthy();
  });

  it("opens the app settings from the mic when the microphone is off", async () => {
    appSettings.canOpenAppSettings.mockReturnValue(true);
    mockSession = { ...sessionWith({}), micPermission: "denied" };
    await renderSession();
    expect(screen.getByText(t("quranCompanion.session.micOff"))).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(t("kids.recite.start")));
    expect(appSettings.openAppSettings).toHaveBeenCalledTimes(1);
    expect(mockSession.toggleMic).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(t("quranCompanion.session.openSettings")));
    expect(appSettings.openAppSettings).toHaveBeenCalledTimes(2);
  });

  it("re-asks for the mic where app settings can't open (web)", async () => {
    mockSession = { ...sessionWith({}), micPermission: "denied" };
    await renderSession();
    expect(screen.getByText(t("quranCompanion.session.micOff"))).toBeTruthy();
    expect(screen.queryByText(t("quranCompanion.session.openSettings"))).toBeNull();
    await fireEvent.press(screen.getByLabelText(t("kids.recite.start")));
    expect(mockSession.toggleMic).toHaveBeenCalled();
    expect(appSettings.openAppSettings).not.toHaveBeenCalled();
  });

  it("says listening stopped after an engine error, and disables the mic", async () => {
    mockSession = { ...sessionWith({}), engineError: "unknown" as never };
    await renderSession();
    expect(screen.getByText(t("quranCompanion.session.listeningStopped"))).toBeTruthy();
    expect(screen.getByLabelText(t("kids.recite.start")).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it("hides the engine error once the session fell back to listen-only", async () => {
    mockSession = {
      ...sessionWith({ engineStatus: "failed", mic: "listening" }),
      engineError: "unknown" as never,
    };
    await renderSession();
    expect(screen.getByText(t("kids.recite.listenOnly"))).toBeTruthy();
    expect(screen.queryByText(t("quranCompanion.session.listeningStopped"))).toBeNull();
  });

  it("offers Stop listening while the reciter plays", async () => {
    mockSession = { ...sessionWith({}), isHearing: true };
    await renderSession();
    await fireEvent.press(screen.getByText(t("kids.recite.stopListening")));
    expect(mockSession.hear).toHaveBeenCalled();
  });

  it("moves between ayahs and can finish from the last one", async () => {
    mockSession = sessionWith({});
    const view = await renderSession();
    await fireEvent.press(screen.getByText(t("kids.recite.next")));
    expect(mockSession.next).toHaveBeenCalled();
    mockSession = sessionWith({ index: 1 });
    await view.rerender(
      <KidsReciteSession passage={PASSAGE} onAgain={jest.fn()} onAnother={jest.fn()} />,
    );
    await fireEvent.press(screen.getByText(t("kids.recite.previous")));
    expect(mockSession.previous).toHaveBeenCalled();
    await fireEvent.press(screen.getByText(t("kids.recite.finish")));
    expect(screen.getByText(t("kids.recite.doneTitle"))).toBeTruthy();
  });

  it("lets the child hear the ayah or finish when the last ayah has words to try", async () => {
    mockSession = sessionWith({
      index: 1,
      settled: true,
      states: ["matched", "confirmedMismatch", "matched", "upcoming"],
    });
    await renderSession();
    expect(screen.getByText(t("kids.recite.tryWordsTitle"))).toBeTruthy();
    await fireEvent.press(screen.getAllByText(t("kids.recite.listen"))[0]);
    expect(mockSession.hear).toHaveBeenCalled();
    await fireEvent.press(screen.getAllByText(t("kids.recite.finish"))[0]);
    expect(screen.getByText(t("kids.recite.doneTitle"))).toBeTruthy();
  });

  it("colours the progress dots: current, recited, and still to come", async () => {
    const dotColors = () =>
      screen
        .getByLabelText(/^Ayah [12] of 2$/)
        .children.map(
          (dot) => flattenStyle((dot as { props: { style: unknown } }).props.style).backgroundColor,
        );
    mockSession = { ...sessionWith({ index: 1 }), settledAyahs: new Set([1]) };
    const view = await renderSession();
    const [recited, current] = dotColors();
    mockSession = sessionWith({});
    await view.rerender(
      <KidsReciteSession passage={PASSAGE} onAgain={jest.fn()} onAnother={jest.fn()} />,
    );
    const [currentFirst, upcoming] = dotColors();
    expect(current).toBe(currentFirst);
    expect(recited).not.toBe(current);
    expect(upcoming).not.toBe(recited);
    expect(upcoming).not.toBe(current);
  });

  it("names an unknown surah by its number in the celebration", async () => {
    mockSession = sessionWith({
      index: 1,
      settled: true,
      states: ["matched", "matched", "matched", "matched"],
    });
    await renderWithTheme(
      <KidsReciteSession
        passage={{ surah: 999, ayahStart: 1, ayahEnd: 2 }}
        onAgain={jest.fn()}
        onAnother={jest.fn()}
      />,
    );
    expect(screen.getByText(t("kids.recite.doneBody", { surah: "999" }))).toBeTruthy();
  });
});

describe("KidsReciteSession language", () => {
  afterEach(resetPreferences);

  it.each([
    [{ translationLocale: "ur", locale: "en" }, "ur"],
    [{ translationLocale: "", locale: "fr" }, "fr"],
    [{ translationLocale: "", locale: "" }, "en"],
  ] as const)("follows %j → %s", async (prefs, language) => {
    await setPreferences(prefs as never);
    mockSession = sessionWith({});
    mockSessionCalls.length = 0;
    await renderSession();
    // The first render reads the seeded preferences (later renders may see them re-hydrated).
    expect(mockSessionCalls[0]).toEqual(expect.objectContaining({ language, mode: "follow" }));
  });
});

describe("KidsReciteSession listener download (listen-only)", () => {
  const original = quranListenerStore.getState();
  const download = jest.fn();
  const cancel = jest.fn();

  beforeEach(() => {
    download.mockReset();
    cancel.mockReset();
    quranListenerStore.setState({ download, cancel });
  });

  afterEach(async () => {
    await act(async () => {
      quranListenerStore.setState({
        download: original.download,
        cancel: original.cancel,
        listener: original.listener,
      });
    });
  });

  it("starts the download and asks before using mobile data", async () => {
    download.mockResolvedValueOnce("needs-cellular-confirm").mockResolvedValueOnce("started");
    mockSession = sessionWith({ engineStatus: "listen-only" });
    await renderSession();
    await fireEvent.press(screen.getByText(t("quranCompanion.listener.download")));
    expect(download).toHaveBeenLastCalledWith(
      DEFAULT_COMPANION_PREFS.engineChoice,
      expect.objectContaining({ allowCellular: false }),
    );
    expect(await screen.findByText(t("quranCompanion.listener.cellularTitle"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("quranCompanion.listener.useMobileData")));
    expect(download).toHaveBeenLastCalledWith(
      DEFAULT_COMPANION_PREFS.engineChoice,
      expect.objectContaining({ allowCellular: true }),
    );
    await waitFor(() =>
      expect(screen.queryByText(t("quranCompanion.listener.cellularTitle"))).toBeNull(),
    );
  });

  it("closes the mobile-data question without downloading", async () => {
    download.mockResolvedValueOnce("needs-cellular-confirm");
    mockSession = sessionWith({ engineStatus: "listen-only" });
    await renderSession();
    await fireEvent.press(screen.getByText(t("quranCompanion.listener.download")));
    await fireEvent.press(await screen.findByText(t("common.cancel")));
    await waitFor(() =>
      expect(screen.queryByText(t("quranCompanion.listener.cellularTitle"))).toBeNull(),
    );
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("does not ask when the download just starts", async () => {
    download.mockResolvedValueOnce("started");
    mockSession = sessionWith({ engineStatus: "listen-only" });
    await renderSession();
    await fireEvent.press(screen.getByText(t("quranCompanion.listener.download")));
    expect(download).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t("quranCompanion.listener.cellularTitle"))).toBeNull();
  });

  it("cancels a running download", async () => {
    await act(async () => {
      quranListenerStore.setState({
        listener: { ...original.listener, status: "downloading", bytesDone: 10, bytesTotal: 100 },
      });
    });
    mockSession = sessionWith({ engineStatus: "listen-only" });
    await renderSession();
    await fireEvent.press(screen.getByText(t("quranCompanion.listener.cancel")));
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
