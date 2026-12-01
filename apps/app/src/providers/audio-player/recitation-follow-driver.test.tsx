import { render } from "@testing-library/react-native";

import { recitationFollowStore } from "@/lib/recitation-follow";
import { RecitationFollowDriver } from "@/providers/audio-player/recitation-follow-driver";
import {
  AudioContext,
  type AudioContextValue,
  type AudioTrack,
  SSR_AUDIO_CONTEXT,
} from "@/providers/audio-player-context";
import { captureAnimationFrames } from "@/test-support/animation-frames";
import { resetRecitation } from "@/test-support/recitation-follow";

const ayahTrack = (id: string, reciter = "Alafasy_128kbps"): AudioTrack => ({
  id,
  title: "Al-Baqarah",
  uri: `https://everyayah.com/data/${reciter}/002255.mp3`,
});

const readPlaybackSeconds = jest.fn(() => 0);

function player(overrides: Partial<AudioContextValue> = {}): AudioContextValue {
  return { ...SSR_AUDIO_CONTEXT, readPlaybackSeconds, ...overrides };
}

async function mount(value: AudioContextValue) {
  const view = await render(
    <AudioContext.Provider value={value}>
      <RecitationFollowDriver />
    </AudioContext.Provider>,
  );
  return {
    update: (next: AudioContextValue) =>
      view.rerender(
        <AudioContext.Provider value={next}>
          <RecitationFollowDriver />
        </AudioContext.Provider>,
      ),
  };
}

const state = () => recitationFollowStore.getState();

describe("RecitationFollowDriver", () => {
  let frames: ReturnType<typeof captureAnimationFrames>;

  beforeEach(() => {
    resetRecitation();
    readPlaybackSeconds.mockReset().mockReturnValue(0);
    frames = captureAnimationFrames();
  });
  afterEach(() => jest.restoreAllMocks());

  it("publishes the Qur'an ayah in the player with its reciter and duration", async () => {
    await mount(player({ current: ayahTrack("2:255"), isPlaying: true, duration: 6 }));
    expect(state()).toMatchObject({
      ayahKey: "2:255",
      reciterDir: "Alafasy_128kbps",
      reciting: true,
      duration: 6,
    });
  });

  it("uses the queued track duration until the player has one", async () => {
    await mount(player({ current: ayahTrack("2:255"), trackDurations: { "2:255": 4 } }));
    expect(state().duration).toBe(4);
  });

  it.each([
    ["a non-Qur'an track", player({ current: { id: "dua-1", title: "", uri: "x" } })],
    ["a finished queue", player({ current: ayahTrack("2:255"), isQueueFinished: true })],
    ["no track", player()],
  ])("publishes nothing for %s", async (_label, value) => {
    await mount(value);
    expect(state().ayahKey).toBeNull();
  });

  it("samples the clock on change and ticks only while reciting with a word reader", async () => {
    readPlaybackSeconds.mockReturnValue(1.23);
    const { update } = await mount(player({ current: ayahTrack("2:255"), isPlaying: true }));
    expect(state().position).toBeCloseTo(1.2);
    // No word-level reader yet: no frame loop.
    expect(frames.frames).toHaveLength(0);

    recitationFollowStore.setState({ wordDemand: 1 });
    await update(player({ current: ayahTrack("2:255"), isPlaying: true, duration: 6 }));
    readPlaybackSeconds.mockReturnValue(2.51);
    await frames.flush(16);
    expect(state().position).toBeCloseTo(2.5);

    // Paused: holds the position, stops ticking.
    await update(player({ current: ayahTrack("2:255"), isPlaying: false, duration: 6 }));
    expect(state().reciting).toBe(false);
    expect(state().position).toBeCloseTo(2.5);
    expect(globalThis.cancelAnimationFrame).toHaveBeenCalled();
  });

  it("clears the word while the translation is spoken", async () => {
    readPlaybackSeconds.mockReturnValue(3);
    await mount(
      player({ current: ayahTrack("2:255"), isPlaying: true, isSpeakingTranslation: true }),
    );
    expect(state()).toMatchObject({ ayahKey: "2:255", reciting: false, position: 0 });
  });
});
