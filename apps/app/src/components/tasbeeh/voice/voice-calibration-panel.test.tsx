import { act, fireEvent, screen } from "@testing-library/react-native";

import { VoiceCalibrationPanel } from "@/components/tasbeeh/voice/voice-calibration-panel";
import { CALIBRATION_LISTEN_THRESHOLD, calibrationFromScores } from "@/lib/tasbeeh-voice/gate";
import type { VoicePipeline, VoicePipelineOptions } from "@/lib/tasbeeh-voice/pipeline";
import { tasbeehVoiceCalibrationStore } from "@/stores/tasbeeh-voice-calibration-store";
import { captureAppStateListener } from "@/test-support/app-state";
import { deferred } from "@/test-support/async";
import { lastCallArgs } from "@/test-support/mock-calls";
import { renderWithTheme } from "@/test-support/render";

const mockCapture = { id: "capture" };
jest.mock("@/lib/quran-companion/audio/capture", () => ({
  useRecitationCapture: () => mockCapture,
}));

const mockStartVoicePipeline = jest.fn();
jest.mock("@/lib/tasbeeh-voice/pipeline", () => ({
  startVoicePipeline: (options: unknown) => mockStartVoicePipeline(options),
}));

const appState = captureAppStateListener();

function pipeline(): VoicePipeline & { stop: jest.Mock } {
  return { stop: jest.fn(async () => {}) } as unknown as VoicePipeline & { stop: jest.Mock };
}

function pipelineOptions(): VoicePipelineOptions {
  return lastCallArgs(mockStartVoicePipeline)[0] as VoicePipelineOptions;
}

async function hit(score: number) {
  await act(async () => {
    pipelineOptions().onHit({ score } as Parameters<VoicePipelineOptions["onHit"]>[0]);
  });
}

async function renderPanel(onDone?: () => void) {
  return renderWithTheme(<VoiceCalibrationPanel phrase="subhanallah" onDone={onDone} />);
}

async function pressStart() {
  await fireEvent.press(screen.getByRole("button", { name: "Start calibration" }));
}

beforeEach(() => {
  mockStartVoicePipeline.mockReset();
  tasbeehVoiceCalibrationStore.setState({ calibration: {}, isReady: true });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("VoiceCalibrationPanel", () => {
  it("shows the title and a Start button before listening", async () => {
    await renderPanel();
    expect(screen.getByText("Calibrate for my voice")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start calibration" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset calibration" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });

  it("listens with the loose calibration gate and shows progress per repetition", async () => {
    const started = pipeline();
    mockStartVoicePipeline.mockResolvedValue(started);
    await renderPanel(jest.fn());
    await pressStart();
    const options = pipelineOptions() as VoicePipelineOptions & { capture: unknown };
    expect(options.capture).toBe(mockCapture);
    expect(options.mode).toBe("spotter");
    expect(options.phrase).toBe("subhanallah");
    expect(options.threshold?.()).toBe(CALIBRATION_LISTEN_THRESHOLD);
    expect(screen.getByText("Heard 0 of 5")).toBeTruthy();
    expect(screen.getByLabelText("Voice calibration")).toBeTruthy();
    // Done / Reset are hidden while listening.
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    await hit(-0.4);
    expect(screen.getByText("Heard 1 of 5")).toBeTruthy();
  });

  it("saves the offset after five repetitions and stops the microphone", async () => {
    const started = pipeline();
    mockStartVoicePipeline.mockResolvedValue(started);
    const scores = [-0.4, -0.5, -0.45, -0.6, -0.42];
    await renderPanel();
    await pressStart();
    for (const score of scores) await hit(score);
    expect(started.stop).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText("Saved. Counting is tuned to your voice on this device."),
    ).toBeTruthy();
    const expected = calibrationFromScores(scores, "strict");
    expect(expected.ok).toBe(true);
    expect(
      tasbeehVoiceCalibrationStore.getState().calibration.subhanallah?.thresholdOffset,
    ).toBeCloseTo(expected.ok ? expected.thresholdOffset : Number.NaN);
    // A saved calibration can be reset from the panel.
    await fireEvent.press(screen.getByRole("button", { name: "Reset calibration" }));
    expect(tasbeehVoiceCalibrationStore.getState().calibration.subhanallah).toBeUndefined();
  });

  it("reports a failure when Stop is pressed before enough was heard", async () => {
    const started = pipeline();
    mockStartVoicePipeline.mockResolvedValue(started);
    await renderPanel();
    await pressStart();
    await hit(-0.4);
    await fireEvent.press(screen.getByRole("button", { name: "Stop" }));
    expect(started.stop).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Couldn't hear it clearly enough. Try again somewhere quieter."),
    ).toBeTruthy();
    expect(tasbeehVoiceCalibrationStore.getState().calibration.subhanallah).toBeUndefined();
  });

  it("fails when the pipeline cannot start", async () => {
    mockStartVoicePipeline.mockRejectedValue(new Error("no model"));
    await renderPanel();
    await pressStart();
    expect(
      screen.getByText("Couldn't hear it clearly enough. Try again somewhere quieter."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start calibration" })).toBeTruthy();
  });

  it("finishes when the pipeline fails or is interrupted before it is ready", async () => {
    // onFailure fires while the pipeline is still starting: nothing to stop yet.
    mockStartVoicePipeline.mockImplementation(async (options: VoicePipelineOptions) => {
      options.onFailure("model-failed" as Parameters<VoicePipelineOptions["onFailure"]>[0]);
      return pipeline();
    });
    await renderPanel();
    await pressStart();
    expect(
      await screen.findByText("Couldn't hear it clearly enough. Try again somewhere quieter."),
    ).toBeTruthy();
  });

  it("finishes when the microphone is interrupted", async () => {
    const started = pipeline();
    mockStartVoicePipeline.mockResolvedValue(started);
    await renderPanel();
    await pressStart();
    await act(async () => {
      pipelineOptions().onInterrupted?.();
    });
    expect(started.stop).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Couldn't hear it clearly enough. Try again somewhere quieter."),
    ).toBeTruthy();
  });

  it("gives up after the calibration timeout", async () => {
    jest.useFakeTimers();
    const started = pipeline();
    mockStartVoicePipeline.mockResolvedValue(started);
    await renderPanel();
    await pressStart();
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(started.stop).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Couldn't hear it clearly enough. Try again somewhere quieter."),
    ).toBeTruthy();
  });

  it("ends the read when the app leaves the foreground, not on an active change", async () => {
    const started = pipeline();
    mockStartVoicePipeline.mockResolvedValue(started);
    await renderPanel();
    await pressStart();
    await act(async () => appState.emit("active"));
    expect(started.stop).not.toHaveBeenCalled();
    expect(screen.getByText("Heard 0 of 5")).toBeTruthy();
    await act(async () => appState.emit("background"));
    expect(started.stop).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Couldn't hear it clearly enough. Try again somewhere quieter."),
    ).toBeTruthy();
    // The background listener is released once the read ends.
    await act(async () => appState.emit("background"));
    expect(started.stop).toHaveBeenCalledTimes(1);
  });

  it("stops the microphone when unmounted while listening", async () => {
    const started = pipeline();
    mockStartVoicePipeline.mockResolvedValue(started);
    const view = await renderPanel();
    await pressStart();
    await act(async () => view.unmount());
    expect(started.stop).toHaveBeenCalledTimes(1);
  });

  it("unmounts cleanly when nothing was started", async () => {
    const view = await renderPanel();
    await act(async () => view.unmount());
    expect(mockStartVoicePipeline).not.toHaveBeenCalled();
  });

  it("never leaves the microphone open when closed while the model loads", async () => {
    const pending = deferred<VoicePipeline>();
    const started = pipeline();
    mockStartVoicePipeline.mockReturnValue(pending.promise);
    const view = await renderPanel();
    await pressStart();
    await act(async () => view.unmount());
    expect(started.stop).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve(started);
      await pending.promise;
    });
    expect(started.stop).toHaveBeenCalledTimes(1);
  });

  it("offers Reset for an existing calibration and Done when given", async () => {
    tasbeehVoiceCalibrationStore.setState({
      calibration: { subhanallah: { thresholdOffset: 0.1, at: "2026-01-01T00:00:00.000Z" } },
    });
    const onDone = jest.fn();
    await renderPanel(onDone);
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Reset calibration" }));
    expect(tasbeehVoiceCalibrationStore.getState().calibration.subhanallah).toBeUndefined();
  });
});
