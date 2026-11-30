import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useRef } from "react";
import { Linking } from "react-native";
import * as Reanimated from "react-native-reanimated";

import { ReciteToFindPanel } from "@/components/quran/recite-to-find-panel";
import i18n from "@/i18n";
import type { ListenerState } from "@/lib/quran-companion/model/download-job";
import {
  createReciteState,
  type ReciteCandidate,
  type ReciteState,
} from "@/lib/recite-to-find/reducer";
import { buildRecitationManifest } from "@/test-support/fixtures/quran-companion";
import { isolateWithSharedReact } from "@/test-support/isolate";
import { mockRouter } from "@/test-support/mocks/expo-router";
import { mockSharedValue } from "@/test-support/mocks/reanimated";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => mockOnline }));
jest.mock("@/hooks/use-recite-to-find", () => ({
  useReciteToFindAvailability: () => mockAvailability,
  useReciteToFind: () => mockRecite,
}));
jest.mock("@/hooks/use-recite-to-find-text", () => ({
  useReciteCandidateArabic: () => mockTexts,
}));
jest.mock("@/stores/quran-listener-store", () => ({
  quranListenerStore: { getState: () => ({ download: mockDownload, cancel: mockCancel }) },
}));

const AYAT_KURSI_START = "ٱللَّهُ لَآ إِلَٰهَ إِلَّا هُوَ";
let mockOnline = true;
let mockTexts: Record<string, string> = {};
const mockDownload = jest.fn(async (): Promise<string> => "started");
const mockCancel = jest.fn();

function listener(overrides: Partial<ListenerState> = {}): ListenerState {
  return {
    status: "ready",
    engine: "tilawa-zipformer",
    manifest: buildRecitationManifest(),
    bytesDone: 0,
    bytesTotal: 0,
    error: null,
    ...overrides,
  };
}

let mockAvailability: {
  available: boolean;
  listener: ListenerState;
  engineChoice: "tilawa-zipformer";
  wifiOnlyDownload: boolean;
};
let mockRecite: {
  state: ReciteState;
  engineStatus: string;
  engineError: string | null;
  mic: string;
  micPermission: string | null;
  level: { value: number };
  canListen: boolean;
  engineWords: jest.Mock;
  toggle: jest.Mock;
  stop: jest.Mock;
  reset: jest.Mock;
};

function found(): ReciteState {
  return {
    ...createReciteState(),
    status: "found",
    candidates: [
      {
        key: "2:255",
        surah: 2,
        ayah: 255,
        ayahEnd: 255,
        score: 0.95,
        strength: "strong",
        confirmed: true,
      },
    ],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOnline = true;
  mockTexts = { "2:255": AYAT_KURSI_START };
  mockAvailability = {
    available: true,
    listener: listener(),
    engineChoice: "tilawa-zipformer",
    wifiOnlyDownload: true,
  };
  mockRecite = {
    state: createReciteState(),
    engineStatus: "ready",
    engineError: null,
    mic: "idle",
    micPermission: "granted",
    level: { value: 0 },
    canListen: true,
    engineWords: jest.fn(() => []),
    toggle: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
    reset: jest.fn(),
  };
});

describe("ReciteToFindPanel", () => {
  it("renders nothing where recite-to-find is unavailable", async () => {
    mockAvailability.available = false;
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers the listener download (with size and privacy) when it is missing", async () => {
    mockAvailability.listener = listener({ status: "not-downloaded", manifest: null });
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText("Download the Qur'an listener")).toBeTruthy();
    expect(screen.getByText(/stays on this device/)).toBeTruthy();
    expect(screen.getByText(/Audio never leaves it/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Download listener"));
    expect(mockDownload).toHaveBeenCalledWith("tilawa-zipformer", {
      wifiOnly: true,
      allowCellular: false,
    });
  });

  it("shows download progress with a cancel action", async () => {
    mockAvailability.listener = listener({
      status: "downloading",
      manifest: null,
      bytesDone: 512,
      bytesTotal: 2048,
    });
    await renderWithTheme(<ReciteToFindPanel />);
    await fireEvent.press(screen.getByText("Cancel"));
    expect(mockCancel).toHaveBeenCalled();
  });

  it("starts listening from the big mic", async () => {
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText("Recite to find an ayah")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Start listening"));
    expect(mockRecite.toggle).toHaveBeenCalled();
  });

  it("says nothing yet while listening with no candidate", async () => {
    mockRecite.mic = "listening";
    mockRecite.state = { ...createReciteState(), status: "listening" };
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByLabelText("Stop listening")).toBeTruthy();
    expect(screen.getByText(/Nothing yet/)).toBeTruthy();
  });

  it("lists a found ayah with its surah, bundled text, and both actions", async () => {
    mockRecite.state = found();
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText("Al-Baqarah")).toBeTruthy();
    expect(screen.getByText("2:255")).toBeTruthy();
    expect(screen.getByText("Strong match")).toBeTruthy();
    await fireEvent.press(screen.getByText("Open in reader"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "2", ayah: "255" },
    });
    await fireEvent.press(screen.getByText("Practice from here"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: "/quran/practice/session",
      params: { surah: "2", from: "255", to: "259", source: "hub" },
    });
  });

  it("while listening with no candidate, shows a live level bar and Hearing you", async () => {
    mockRecite.mic = "listening";
    mockRecite.state = { ...createReciteState(), status: "listening" };
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText("Hearing you…")).toBeTruthy();
    expect(screen.getByTestId("recite-live-level").props.accessibilityLabel).toBe(
      "Microphone level",
    );
    expect(screen.queryByTestId("recite-live-card")).toBeNull();
  });

  it("while listening, shows the best guess with the words heard so far lit up", async () => {
    mockRecite.mic = "listening";
    mockRecite.engineWords.mockReturnValue(["ٱللَّهُ", "لَآ", "إِلَٰهَ", "إِلَّا", "هُوَ"]);
    mockRecite.state = {
      ...found(),
      status: "listening",
      candidates: [{ ...found().candidates[0], strength: "likely", confirmed: false }],
      live: { surah: 2, ayah: 255, matched: [0, 1], totalWords: 5 },
    };
    await renderWithTheme(<ReciteToFindPanel />);
    const card = screen.getByTestId("recite-live-card");
    expect(card).toBeTruthy();
    expect(screen.getByText("Al-Baqarah · Ayah 255")).toBeTruthy();
    expect(screen.getAllByText("Likely").length).toBeGreaterThan(0);
    const words = screen.getByTestId("recite-live-words").props.children as {
      props: { style?: unknown };
    }[];
    expect(words).toHaveLength(5);
    expect(words[0]?.props.style).toBeTruthy();
    expect(words[1]?.props.style).toBeTruthy();
    expect(words[2]?.props.style).toBeUndefined();
    expect(mockRecite.engineWords).toHaveBeenCalledWith(2, 255);
  });

  it("keeps the mic tappable while finishing up (no dead taps)", async () => {
    mockRecite.mic = "settling";
    mockRecite.state = { ...createReciteState(), status: "listening" };
    await renderWithTheme(<ReciteToFindPanel />);
    const mic = screen.getByLabelText("Start listening");
    expect(mic.props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(mic);
    expect(mockRecite.toggle).toHaveBeenCalled();
  });

  it("explains a refused microphone", async () => {
    mockRecite.micPermission = "denied";
    mockRecite.state = { ...createReciteState(), status: "error", error: "mic-denied" };
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(/Microphone access is off/)).toBeTruthy();
  });
});

const t = (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars);

function candidate(overrides: Partial<ReciteCandidate> = {}): ReciteCandidate {
  return {
    key: "2:255",
    surah: 2,
    ayah: 255,
    ayahEnd: 255,
    score: 0.95,
    strength: "strong",
    confirmed: true,
    ...overrides,
  };
}

function withCandidates(
  candidates: ReciteCandidate[],
  overrides: Partial<ReciteState> = {},
): ReciteState {
  return { ...createReciteState(), status: "found", candidates, ...overrides };
}

describe("ReciteToFindPanel — status copy", () => {
  it.each([
    ["loading", "preparing"],
    ["idle", "preparing"],
    ["failed", "failed"],
  ])("engine %s shows the %s status and disables the mic", async (engineStatus, key) => {
    mockRecite.engineStatus = engineStatus;
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t(`reciteToFind.status.${key}`))).toBeTruthy();
    expect(screen.getByText(t(`reciteToFind.status.${key}Hint`))).toBeTruthy();
    const mic = screen.getByLabelText(t("reciteToFind.mic.start"));
    expect(mic.props.accessibilityState).toMatchObject({ disabled: true, busy: false });
  });

  it("narrows once a candidate shows up while listening", async () => {
    mockRecite.mic = "starting";
    mockRecite.state = withCandidates([candidate()], { status: "listening" });
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t("reciteToFind.status.narrowing"))).toBeTruthy();
    expect(screen.getByText(t("reciteToFind.results.live"))).toBeTruthy();
  });

  it("explains a take that could not be placed", async () => {
    mockRecite.state = { ...createReciteState(), status: "nothing" };
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t("reciteToFind.status.nothing"))).toBeTruthy();
    expect(screen.getByText(t("reciteToFind.status.nothingHint"))).toBeTruthy();
  });

  it("shows the engine error copy (no settings action) for a non-microphone failure", async () => {
    mockRecite.state = { ...createReciteState(), status: "error", error: "interrupted" };
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t("reciteToFind.status.stopped"))).toBeTruthy();
    expect(screen.getByText(t("quranCompanion.error.interrupted"))).toBeTruthy();
    expect(screen.queryByText(t("reciteToFind.error.openSettings"))).toBeNull();
  });

  it("does not show a callout for an engine error outside an error take", async () => {
    mockRecite.engineError = "interrupted";
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.queryByText(t("quranCompanion.error.interrupted"))).toBeNull();
  });

  it("opens the OS settings from a refused-microphone notice", async () => {
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    try {
      mockRecite.state = { ...createReciteState(), status: "error", error: "mic-denied" };
      await renderWithTheme(<ReciteToFindPanel />);
      await fireEvent.press(screen.getByText(t("reciteToFind.error.openSettings")));
      expect(openSettings).toHaveBeenCalledTimes(1);
    } finally {
      openSettings.mockRestore();
    }
  });
});

describe("ReciteToFindPanel — results", () => {
  it("puts the matches beside the mic in the two-pane layout", async () => {
    mockRecite.state = withCandidates([candidate()]);
    await renderWithTheme(<ReciteToFindPanel twoPane />);
    expect(screen.getByText(t("reciteToFind.results.title"))).toBeTruthy();
    expect(screen.getByLabelText(t("reciteToFind.mic.start"))).toBeTruthy();
    expect(screen.getByText("Al-Baqarah")).toBeTruthy();
  });

  it("shows a passage range, a secondary card and the likely / possible strengths", async () => {
    mockRecite.state = withCandidates([
      candidate({ key: "2:255", ayahEnd: 257, strength: "possible" }),
      candidate({ key: "1:1", surah: 1, ayah: 1, ayahEnd: 1, strength: "likely" }),
    ]);
    await renderWithTheme(<ReciteToFindPanel />);
    expect(
      screen.getByText(t("reciteToFind.result.range", { surah: 2, from: 255, to: 257 })),
    ).toBeTruthy();
    expect(screen.getByText("1:1")).toBeTruthy();
    expect(screen.getByText(t("reciteToFind.strength.possible"))).toBeTruthy();
    expect(screen.getByText(t("reciteToFind.strength.likely"))).toBeTruthy();
    // 1:1 has no bundled text in this take: no Arabic line for it.
    expect(screen.getAllByText(AYAT_KURSI_START)).toHaveLength(1);
    await fireEvent.press(screen.getAllByText(t("reciteToFind.result.practise"))[0]);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/practice/session",
      params: { surah: "2", from: "255", to: "257", source: "hub" },
    });
  });

  it("falls back to the surah number and drops practice for an unknown surah", async () => {
    mockRecite.state = withCandidates([
      candidate({ key: "200:1", surah: 200, ayah: 1, ayahEnd: 1 }),
    ]);
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText("200")).toBeTruthy();
    expect(screen.getByText(t("reciteToFind.result.open"))).toBeTruthy();
    expect(screen.queryByText(t("reciteToFind.result.practise"))).toBeNull();
  });
});

describe("ReciteToFindPanel — live card", () => {
  beforeEach(() => {
    mockRecite.mic = "listening";
  });

  it("shows the best guess's first ayah when the tracker is elsewhere", async () => {
    mockRecite.state = withCandidates([candidate({ strength: "strong" })], {
      status: "listening",
      live: { surah: 3, ayah: 2, matched: [0], totalWords: 4 },
    });
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText("Al-Baqarah · Ayah 255")).toBeTruthy();
    expect(screen.getAllByText(t("reciteToFind.strength.strong")).length).toBeGreaterThan(0);
    const words = screen.getByTestId("recite-live-words").props.children as {
      props: { style?: unknown };
    }[];
    expect(words.length).toBeGreaterThan(0);
    expect(words.every((word) => word.props.style === undefined)).toBe(true);
    expect(mockRecite.engineWords).not.toHaveBeenCalled();
  });

  it("follows the tracker inside a passage without engine words", async () => {
    mockTexts = {};
    const { engineWords: _unused, ...rest } = mockRecite;
    mockRecite = rest as typeof mockRecite;
    mockRecite.state = withCandidates(
      [candidate({ key: "200:1", surah: 200, ayah: 1, ayahEnd: 3, strength: "possible" })],
      { status: "listening", live: { surah: 200, ayah: 2, matched: [], totalWords: 0 } },
    );
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t("reciteToFind.live.ref", { name: "200", ayah: 2 }))).toBeTruthy();
    expect(screen.getAllByText(t("reciteToFind.strength.possible")).length).toBeGreaterThan(0);
    // No bundled text for the ayah: no word line.
    expect(screen.queryByTestId("recite-live-words")).toBeNull();
  });

  it("shows the first ayah while no live position is known yet", async () => {
    mockRecite.state = withCandidates([candidate({ strength: "likely" })], {
      status: "listening",
      live: null,
    });
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText("Al-Baqarah · Ayah 255")).toBeTruthy();
  });
});

describe("ReciteToFindPanel — mic animation", () => {
  let worklets: (() => Record<string, unknown>)[] = [];

  beforeEach(() => {
    worklets = [];
    jest
      .spyOn(Reanimated, "useSharedValue")
      .mockImplementation((initial) => useRef(mockSharedValue(initial)).current as never);
    jest.spyOn(Reanimated, "useAnimatedStyle").mockImplementation((worklet) => {
      worklets.push(worklet as () => Record<string, unknown>);
      return {};
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Mic ring styles (`opacity` first) — PressableScale's own press style starts with `transform`. */
  const ringStyles = () =>
    worklets.map((worklet) => worklet()).filter((style) => Object.keys(style)[0] === "opacity") as {
      opacity: number;
      transform: { scale: number }[];
    }[];

  it("keeps both rings hidden while idle", async () => {
    mockRecite.level.value = 0.5;
    await renderWithTheme(<ReciteToFindPanel />);
    const rings = ringStyles();
    expect(rings.length).toBeGreaterThanOrEqual(2);
    expect(rings.every((ring) => ring.opacity === 0)).toBe(true);
    expect(rings.slice(-2)[0]?.transform).toEqual([{ scale: 1 }]);
  });

  it("follows the voice level while listening", async () => {
    mockRecite.mic = "listening";
    mockRecite.level.value = 0.5;
    mockRecite.state = { ...createReciteState(), status: "listening" };
    await renderWithTheme(<ReciteToFindPanel />);
    const [levelRing, pulseRing] = ringStyles().slice(-2);
    expect(levelRing?.opacity).toBeCloseTo(0.55);
    expect(levelRing?.transform[0]?.scale).toBeCloseTo(1.175);
    expect(pulseRing?.opacity).toBeGreaterThanOrEqual(0);
    expect(pulseRing?.opacity).toBeLessThanOrEqual(0.35);
    // The live card's level bar tracks the same level.
    const bars = worklets.map((worklet) => worklet()).filter((style) => "width" in style);
    expect(bars.at(-1)).toEqual({ width: "50%" });
  });
});

describe("ReciteToFindPanel — listener download", () => {
  it("asks before using mobile data and retries with it on confirm", async () => {
    mockAvailability.listener = listener({ status: "not-downloaded", manifest: null });
    mockDownload.mockResolvedValueOnce("needs-cellular-confirm").mockResolvedValue("started");
    await renderWithTheme(<ReciteToFindPanel />);
    await fireEvent.press(screen.getByText(t("reciteToFind.download.action")));
    expect(await screen.findByText(t("quranCompanion.listener.cellularTitle"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("quranCompanion.listener.useMobileData")));
    expect(mockDownload).toHaveBeenLastCalledWith("tilawa-zipformer", {
      wifiOnly: true,
      allowCellular: true,
    });
    await waitFor(() =>
      expect(screen.queryByText(t("quranCompanion.listener.cellularTitle"))).toBeNull(),
    );
  });

  it("closes the mobile-data question without downloading on cancel", async () => {
    mockAvailability.listener = listener({ status: "not-downloaded", manifest: null });
    mockDownload.mockResolvedValueOnce("needs-cellular-confirm");
    await renderWithTheme(<ReciteToFindPanel />);
    await fireEvent.press(screen.getByText(t("reciteToFind.download.action")));
    await screen.findByText(t("quranCompanion.listener.cellularTitle"));
    await fireEvent.press(screen.getByText(t("common.cancel")));
    await waitFor(() =>
      expect(screen.queryByText(t("quranCompanion.listener.cellularTitle"))).toBeNull(),
    );
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it("says it is checking the file while verifying", async () => {
    mockAvailability.listener = listener({ status: "verifying", manifest: null });
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t("quranCompanion.listener.verifying"))).toBeTruthy();
  });

  it.each([
    ["the failure's own copy", "no-connection" as const, "quranCompanion.error.noConnection"],
    ["a generic notice without a code", null, "quranCompanion.error.unknown"],
  ])("a failed download shows %s and a retry", async (_label, error, key) => {
    mockAvailability.listener = listener({ status: "failed", manifest: null, error });
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t(key))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("quranCompanion.listener.tryAgain")));
    expect(mockDownload).toHaveBeenCalledWith("tilawa-zipformer", {
      wifiOnly: true,
      allowCellular: false,
    });
  });

  it("asks to connect first when offline", async () => {
    mockOnline = false;
    mockAvailability.listener = listener({ status: "not-downloaded", manifest: null });
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(t("reciteToFind.download.offline"))).toBeTruthy();
    expect(screen.queryByText(t("reciteToFind.download.action"))).toBeNull();
  });
});

describe("ReciteToFindPanel — candidate text", () => {
  it("gives the featured match four lines of Arabic and the others two", async () => {
    mockTexts = { "2:255": AYAT_KURSI_START, "1:1": "بِسْمِ ٱللَّهِ" };
    mockRecite.state = withCandidates([
      candidate(),
      candidate({ key: "1:1", surah: 1, ayah: 1, ayahEnd: 1, strength: "likely" }),
    ]);
    await renderWithTheme(<ReciteToFindPanel />);
    expect(screen.getByText(AYAT_KURSI_START).props.numberOfLines).toBe(4);
    expect(screen.getByText("بِسْمِ ٱللَّهِ").props.numberOfLines).toBe(2);
  });
});

describe("ReciteToFindPanel — web line heights", () => {
  // The styles read `Platform.OS` at import: load a web copy (sharing React).
  const web = isolateWithSharedReact(() => {
    (require("@/test-support/platform") as typeof import("@/test-support/platform")).setPlatform({
      OS: "web",
    });
    return {
      Panel: (
        require("@/components/quran/recite-to-find-panel") as typeof import("@/components/quran/recite-to-find-panel")
      ).ReciteToFindPanel,
      render: (require("@/test-support/render") as typeof import("@/test-support/render"))
        .renderWithTheme,
      rntl: require("@testing-library/react-native") as typeof import("@testing-library/react-native"),
    };
  });

  it("uses the tighter web line height for the live Arabic words", async () => {
    mockRecite.mic = "listening";
    mockRecite.state = withCandidates([candidate()], {
      status: "listening",
      live: { surah: 2, ayah: 255, matched: [0], totalWords: 5 },
    });
    await web.render(<web.Panel />);
    const words = web.rntl.screen.getByTestId("recite-live-words");
    expect(flattenStyle(words.props.style).lineHeight).toBe(44);
  });
});
