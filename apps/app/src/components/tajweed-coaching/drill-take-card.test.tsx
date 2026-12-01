import { act, fireEvent, screen } from "@testing-library/react-native";

import { PronunciationConsentSheet } from "@/components/quran/pronunciation-consent-sheet";
import { useIsOnline } from "@/hooks/use-is-online";
import en from "@/i18n/en.json";
import { judgeDrill } from "@/lib/quran-companion/pronunciation/judge";
import { captureAppStateListener } from "@/test-support/app-state";
import { deferred } from "@/test-support/async";
import { lastProps } from "@/test-support/mock-calls";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { renderWithTheme } from "@/test-support/render";

import { DrillTakeCard } from "./drill-take-card";

type Model = { calibration: unknown; defaultContext: string } | null;
type MockState = {
  status: "unavailable" | "needs-consent" | "not-downloaded" | "downloading" | "ready" | "failed";
  bytesDone: number;
  bytesTotal: number;
  error: string | null;
  errorNeeds: string | null;
  model: Model;
  cached: { version: string; context: string; reliable: string[] } | null;
};
type TakeResult = { heads: unknown[]; heardSpeech: boolean };

let mockState: MockState;
const mockStore = {
  open: jest.fn(async (): Promise<Model> => null),
  download: jest.fn(async () => undefined),
  consentAndDownload: jest.fn(async () => undefined),
};
const mockClient = {
  startTake: jest.fn(
    async (_heads: string[], _onSpeech: (speech: boolean) => void, _onEnd: () => void) => undefined,
  ),
  finishTake: jest.fn(async (): Promise<TakeResult> => ({ heads: [], heardSpeech: true })),
  cancelTake: jest.fn(async () => undefined),
  prepareTake: jest.fn(async (_heads: string[]) => undefined),
};

jest.mock("@/stores/quran-pronunciation-store", () => ({
  quranPronunciationStore: { getState: () => mockStore },
  // A getter: the factory runs when the subject is imported, before `mockClient` is initialised.
  get pronunciationClient() {
    return mockClient;
  },
  useEnsurePronunciationLoaded: jest.fn(),
  usePronunciationState: () => mockState,
}));
jest.mock("@/stores/quran-companion-prefs-store", () => ({
  useEnsureCompanionPrefsLoaded: jest.fn(),
}));
jest.mock("@/components/quran/use-quran-lab-sharing-theme", () => ({
  useQuranLabSharingTheme: jest.fn(),
}));
jest.mock("@/hooks/use-is-online", () => ({ useIsOnline: jest.fn(() => true) }));
jest.mock("@/components/quran/pronunciation-consent-sheet", () => ({
  PronunciationConsentSheet: jest.fn(() => null),
}));
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock("@/lib/quran-companion/pronunciation/judge", () => ({
  ...jest.requireActual("@/lib/quran-companion/pronunciation/judge"),
  judgeDrill: jest.fn(() => "matched"),
}));

const appState = captureAppStateListener();
const P = en.quranCompanion.pronunciation;
const MODEL = { calibration: { tau: 1 }, defaultContext: "ctx-model" };
const mockedJudge = jest.mocked(judgeDrill);
const mockedOnline = jest.mocked(useIsOnline);

function sdkError(code: string, needs?: string) {
  return Object.assign(new Error(code), { code, ...(needs && { errorCause: { needs } }) });
}

async function setup(
  state: Partial<MockState> = {},
  props: Partial<Parameters<typeof DrillTakeCard>[0]> = {},
) {
  mockState = {
    status: "ready",
    bytesDone: 0,
    bytesTotal: 0,
    error: null,
    errorNeeds: null,
    model: MODEL,
    cached: { version: "1", context: "ctx-cached", reliable: ["qalqalah"] },
    ...state,
  };
  const onVerdict = jest.fn();
  const view = await renderWithTheme(
    <DrillTakeCard head="qalqalah" onVerdict={onVerdict} {...props} />,
  );
  return { onVerdict, view };
}

function lastStart() {
  const call = mockClient.startTake.mock.lastCall;
  if (!call) throw new Error("startTake was never called");
  return call;
}

const recite = () => screen.getByRole("button", { name: P.recite });

async function startTake() {
  await act(async () => {
    await fireEvent.press(recite());
  });
}

/** The SDK ends the take by itself (silence / time limit). */
async function sdkEndsTake() {
  await act(async () => lastStart()[2]());
}

beforeEach(() => {
  jest.clearAllMocks();
  resetAudioPlayerMock();
  mockedOnline.mockReturnValue(true);
  mockedJudge.mockReturnValue("matched");
  mockStore.open.mockResolvedValue(null);
  mockClient.startTake.mockResolvedValue(undefined);
  mockClient.finishTake.mockResolvedValue({ heads: [], heardSpeech: true });
});

describe("DrillTakeCard — model states", () => {
  it("says drills aren't available where the listener can't run", async () => {
    await setup({ status: "unavailable" });
    expect(screen.getByText(en.tajweedCoaching.drill.unavailable)).toBeTruthy();
  });

  it("asks for consent, then downloads after agreeing", async () => {
    await setup({ status: "needs-consent" });
    expect(screen.getByText(P.needsSetup)).toBeTruthy();
    expect(screen.queryByText(P.needsConnectionOnce)).toBeNull();
    expect(lastProps(PronunciationConsentSheet).visible).toBe(false);

    await fireEvent.press(screen.getByRole("button", { name: P.setUp }));
    expect(lastProps(PronunciationConsentSheet).visible).toBe(true);

    await act(async () => lastProps(PronunciationConsentSheet).onClose());
    expect(lastProps(PronunciationConsentSheet).visible).toBe(false);

    await fireEvent.press(screen.getByRole("button", { name: P.setUp }));
    await act(async () => lastProps(PronunciationConsentSheet).onAgree());
    expect(lastProps(PronunciationConsentSheet).visible).toBe(false);
    expect(mockStore.consentAndDownload).toHaveBeenCalledTimes(1);
  });

  it("needs a connection once to set up while offline", async () => {
    mockedOnline.mockReturnValue(false);
    await setup({ status: "needs-consent" });
    expect(screen.getByText(P.needsConnectionOnce)).toBeTruthy();
    expect(screen.getByRole("button", { name: P.setUp })).toBeDisabled();
  });

  it("offers the download when the model isn't on the device", async () => {
    await setup({ status: "not-downloaded" });
    expect(screen.getByText(P.notOnDevice)).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: en.quranCompanion.listener.download }),
    );
    expect(mockStore.download).toHaveBeenCalledTimes(1);
  });

  it("explains a failed download and disables retrying offline", async () => {
    mockedOnline.mockReturnValue(false);
    await setup({ status: "failed", error: "needs_connection", errorNeeds: "lease" });
    expect(screen.getByText(P.error.needsRenewal)).toBeTruthy();
    expect(screen.getByText(P.needsConnectionOnce)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: en.quranCompanion.listener.download }),
    ).toBeDisabled();
  });

  it("shows download progress once the size is known", async () => {
    await setup({ status: "downloading", bytesDone: 25, bytesTotal: 100 });
    expect(screen.getByText(P.downloading)).toBeTruthy();
    expect(screen.getByLabelText(en.a11yProgress.modelDownload)).toBeTruthy();
  });

  it("shows no progress bar before the size is known", async () => {
    await setup({ status: "downloading" });
    expect(screen.getByText(P.downloading)).toBeTruthy();
    expect(screen.queryByLabelText(en.a11yProgress.modelDownload)).toBeNull();
  });

  it("opens the model once it is on the device, keeping Recite disabled until then", async () => {
    await setup({ model: null });
    expect(mockStore.open).toHaveBeenCalledTimes(1);
    expect(recite()).toBeDisabled();
    expect(mockClient.prepareTake).not.toHaveBeenCalled();
  });

  it("offers Try again when the model is on the device but couldn't open", async () => {
    await setup({ model: null, error: "invalid_key" });
    expect(screen.getByText(P.error.paused)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: P.tryAgain }));
    expect(mockStore.open).toHaveBeenCalledTimes(2);
  });

  it("disables Try again offline", async () => {
    mockedOnline.mockReturnValue(false);
    await setup({ model: null, error: "needs_connection" });
    expect(screen.getByRole("button", { name: P.tryAgain })).toBeDisabled();
  });

  it("says when this sound isn't validated by the loaded calibration", async () => {
    await setup({ cached: { version: "1", context: "c", reliable: ["ghunna"] } });
    expect(screen.getByText(P.notAvailableForSound)).toBeTruthy();
    expect(screen.queryByRole("button", { name: P.recite })).toBeNull();
  });

  it("warms the engine for this drill's heads when the sound is validated", async () => {
    await setup();
    expect(mockClient.prepareTake).toHaveBeenCalledWith([
      "attr_qalqalah",
      "log_probs",
      "timing_log_probs",
    ]);
    expect(screen.getByText(P.feedbackDisclaimer)).toBeTruthy();
  });

  it("lets an unknown calibration through without warming the engine", async () => {
    await setup({ cached: null });
    expect(recite()).toBeEnabled();
    expect(mockClient.prepareTake).not.toHaveBeenCalled();
  });
});

describe("DrillTakeCard — a take", () => {
  it("listens, shows the speech cue, then judges the take on Stop", async () => {
    const { onVerdict } = await setup();
    await startTake();

    expect(mockAudioPlayer.stop).toHaveBeenCalled();
    expect(lastStart()[0]).toEqual(["attr_qalqalah", "log_probs", "timing_log_probs"]);
    expect(screen.getByText(P.listening)).toBeTruthy();

    await act(async () => lastStart()[1](true));
    expect(screen.getByText(P.hearingYou)).toBeTruthy();

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: P.stop }));
    });

    expect(mockedJudge).toHaveBeenCalledWith({
      head: "qalqalah",
      heads: [],
      calibration: MODEL.calibration,
      context: "ctx-model",
      heardSpeech: true,
    });
    expect(onVerdict).toHaveBeenCalledWith("matched");
    expect(screen.getByText(P.verdictMatched)).toBeTruthy();
    expect(recite()).toBeEnabled();
  });

  it("finishes when the SDK ends the take by itself", async () => {
    mockedJudge.mockReturnValue("try-again");
    await setup();
    await startTake();
    await sdkEndsTake();
    expect(mockClient.finishTake).toHaveBeenCalledTimes(1);
    expect(screen.getByText(P.verdictTryAgain)).toBeTruthy();
  });

  it("ignores a late end callback once the take is over", async () => {
    await setup();
    await startTake();
    await sdkEndsTake();
    await sdkEndsTake();
    expect(mockClient.finishTake).toHaveBeenCalledTimes(1);
  });

  it("disables Recite while judging", async () => {
    const pending = deferred<TakeResult>();
    mockClient.finishTake.mockReturnValue(pending.promise);
    await setup();
    await startTake();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: P.stop }));
    });
    expect(recite()).toBeDisabled();
    await act(async () => pending.resolve({ heads: [], heardSpeech: false }));
    expect(recite()).toBeEnabled();
  });

  it("falls back to the cached context and no calibration when the model can't open", async () => {
    mockedJudge.mockReturnValue("not-sure");
    await setup();
    await startTake();
    // The model goes away mid-take and can't be reopened. The SDK's end callback closes
    // over the state seen when the take started, so drop the model from that same object.
    mockState.model = null;
    await sdkEndsTake();

    expect(mockedJudge).toHaveBeenCalledWith(
      expect.objectContaining({ calibration: null, context: "ctx-cached" }),
    );
    expect(screen.getByText(P.verdictNotSure)).toBeTruthy();
  });

  it("reopens the model to judge, using an empty context when none is known", async () => {
    await setup();
    await startTake();
    Object.assign(mockState, { model: null, cached: null });
    mockStore.open.mockResolvedValue({ calibration: { tau: 2 }, defaultContext: "" });
    await sdkEndsTake();

    expect(mockedJudge).toHaveBeenCalledWith(
      expect.objectContaining({ calibration: { tau: 2 }, context: "" }),
    );
  });

  it("uses no context at all when the reopened model and cache have none", async () => {
    await setup();
    await startTake();
    Object.assign(mockState, { model: null, cached: null });
    mockStore.open.mockResolvedValue(null);
    await sdkEndsTake();

    expect(mockedJudge).toHaveBeenCalledWith(
      expect.objectContaining({ calibration: null, context: "" }),
    );
  });

  it("shows why the take failed, but stays quiet when it was cancelled", async () => {
    await setup();
    await startTake();
    mockClient.finishTake.mockRejectedValueOnce(sdkError("cancelled"));
    await sdkEndsTake();
    expect(screen.queryByText(P.error.busy)).toBeNull();
    expect(recite()).toBeEnabled();

    await startTake();
    mockClient.finishTake.mockRejectedValueOnce(sdkError("download_failed"));
    await sdkEndsTake();
    expect(screen.getByText(P.error.busy)).toBeTruthy();
  });

  it("reports a take that couldn't start", async () => {
    mockClient.startTake.mockRejectedValueOnce(sdkError("needs_connection"));
    await setup();
    await startTake();
    expect(screen.getByText(P.error.noConnection)).toBeTruthy();
    expect(recite()).toBeEnabled();
  });

  it("ends a take when the app leaves the foreground", async () => {
    await setup();
    await startTake();
    await act(async () => appState.emit("background"));
    expect(mockClient.cancelTake).toHaveBeenCalledTimes(1);
    expect(recite()).toBeTruthy();
  });

  it("ignores app-state changes when no take is running, and foregrounding", async () => {
    await setup();
    await act(async () => appState.emit("background"));
    await startTake();
    await act(async () => appState.emit("active"));
    expect(mockClient.cancelTake).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: P.stop })).toBeTruthy();
  });

  it("cancels any take on unmount", async () => {
    const { view } = await setup();
    await view.unmount();
    expect(mockClient.cancelTake).toHaveBeenCalledTimes(1);
  });
});
