import { act, renderHook } from "@testing-library/react-native";
import type { AudioPlayer } from "expo-audio";

import { buildAudioTrack, buildTtsTrack } from "@/test-support/fixtures/audio";
import { usePlatform } from "@/test-support/platform";

import { refreshLockScreenTimeline } from "./lock-screen-sync";
import { LOCK_SCREEN_TIMELINE_REFRESH_MS, useLockScreenQueue } from "./use-lock-screen-queue";

jest.mock("./lock-screen-sync", () => ({
  refreshLockScreenTimeline: jest.fn(() => true),
}));

type SeekListener = (event: { position: number }) => void;

/** A fake expo-audio player that records `lockScreenSeekRequest` listeners. */
function buildPlayer() {
  const listeners: SeekListener[] = [];
  const remove = jest.fn();
  const player = {
    addListener: jest.fn((event: string, cb: SeekListener) => {
      if (event === "lockScreenSeekRequest") listeners.push(cb);
      return { remove };
    }),
  };
  return {
    player: player as unknown as AudioPlayer,
    remove,
    emitSeek: (position: number) => {
      for (const cb of listeners) cb({ position });
    },
  };
}

const surah = [buildAudioTrack({ id: "1:1" }), buildAudioTrack({ id: "1:2" })];
const durations = { "1:1": 4, "1:2": 6 };

function setup(overrides: { queue?: typeof surah; isTransitioning?: boolean } = {}) {
  const a = buildPlayer();
  const b = buildPlayer();
  const queue = overrides.queue ?? surah;
  const seekToQueuePosition = jest.fn();
  const getActive = jest.fn(() => a.player);
  const props = {
    playerA: a.player,
    playerB: b.player,
    queue,
    index: 1,
    trackDurations: durations,
    isTransitioning: overrides.isTransitioning ?? false,
    queueRef: { current: queue },
    getActive,
    seekToQueuePosition,
  };
  return { a, b, props, seekToQueuePosition, getActive };
}

describe("useLockScreenQueue on native", () => {
  usePlatform({ OS: "ios" });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(refreshLockScreenTimeline).mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it("routes a lock-screen seek from either player through the queue", async () => {
    const { a, b, props, seekToQueuePosition } = setup();
    await renderHook(() => useLockScreenQueue(props));

    a.emitSeek(7.5);
    b.emitSeek(-3);
    expect(seekToQueuePosition).toHaveBeenNthCalledWith(1, 7.5);
    expect(seekToQueuePosition).toHaveBeenNthCalledWith(2, 0);
  });

  it("ignores seeks for a single track or a bad position", async () => {
    const single = [buildAudioTrack({ id: "dua" })];
    const { a, props, seekToQueuePosition } = setup({ queue: single });
    await renderHook(() => useLockScreenQueue(props));
    a.emitSeek(3);

    props.queueRef.current = surah;
    a.emitSeek(Number.NaN);
    expect(seekToQueuePosition).not.toHaveBeenCalled();
  });

  it("removes both listeners on unmount", async () => {
    const { a, b, props } = setup();
    const { unmount } = await renderHook(() => useLockScreenQueue(props));
    await act(async () => unmount());
    expect(a.remove).toHaveBeenCalled();
    expect(b.remove).toHaveBeenCalled();
  });

  it("refreshes the timeline once duration estimates settle", async () => {
    const { a, props } = setup();
    const { rerender } = await renderHook((p: typeof props) => useLockScreenQueue(p), {
      initialProps: props,
    });
    await act(async () => {
      jest.advanceTimersByTime(LOCK_SCREEN_TIMELINE_REFRESH_MS - 1);
    });
    const updated = { ...durations, "1:2": 6.5 };
    await rerender({ ...props, trackDurations: updated });
    await act(async () => {
      jest.advanceTimersByTime(LOCK_SCREEN_TIMELINE_REFRESH_MS - 1);
    });
    expect(refreshLockScreenTimeline).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(refreshLockScreenTimeline).toHaveBeenCalledTimes(1);
    expect(refreshLockScreenTimeline).toHaveBeenCalledWith(a.player, surah[1], 1, surah, updated);
  });

  it("does not refresh during a hop or for a spoken track", async () => {
    const hopping = setup({ isTransitioning: true });
    await renderHook(() => useLockScreenQueue(hopping.props));
    const spoken = [buildTtsTrack({ id: "t1" }), buildTtsTrack({ id: "t2" })];
    const tts = setup({ queue: spoken });
    await renderHook(() => useLockScreenQueue(tts.props));
    await act(async () => {
      jest.advanceTimersByTime(LOCK_SCREEN_TIMELINE_REFRESH_MS);
    });
    expect(refreshLockScreenTimeline).not.toHaveBeenCalled();
  });
});

describe.each([
  ["web", { OS: "web" as const }],
  ["TV", { isTV: true }],
])("useLockScreenQueue on %s", (_label, platform) => {
  usePlatform(platform);

  it("never subscribes or refreshes", async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(refreshLockScreenTimeline).mockClear();
      const { a, props } = setup();
      await renderHook(() => useLockScreenQueue(props));
      await act(async () => {
        jest.advanceTimersByTime(LOCK_SCREEN_TIMELINE_REFRESH_MS);
      });
      expect(a.player.addListener).not.toHaveBeenCalled();
      expect(refreshLockScreenTimeline).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
