import { act, renderHook } from "@testing-library/react-native";
import type { AudioPlayer } from "expo-audio";

import {
  invalidateCachedAudioUri,
  isAudioLocalCacheEnabled,
  peekCachedAudioUri,
  peekNativeCachedAudioUri,
  resolveCachedAudioUri,
} from "@/lib/audio-cache";
import {
  isLocalPlaybackUri,
  preloadTrackUri,
  resolveTrackSource,
  waitForPlayerReady,
  warmUpcomingTrackUris,
} from "@/lib/audio-track-source";
import type { AudioTrack } from "@/providers/audio-player-types";
import { usePlatformSwitch } from "@/test-support/platform";

import type { DoubleBufferedPlayers, PlayerSlot } from "./use-double-buffered-players";
import { useTrackLoader } from "./use-track-loader";

jest.mock("@/lib/audio-cache", () => ({
  invalidateCachedAudioUri: jest.fn(async () => undefined),
  isAudioLocalCacheEnabled: jest.fn(() => true),
  peekCachedAudioUri: jest.fn(() => null),
  peekNativeCachedAudioUri: jest.fn(async () => null),
  resolveCachedAudioUri: jest.fn(async (uri: string) => uri),
}));

jest.mock("@/lib/audio-track-source", () => ({
  isLocalPlaybackUri: jest.fn((uri: string) => uri.startsWith("file:") || uri.startsWith("blob:")),
  preloadTrackUri: jest.fn(async () => undefined),
  resolveTrackSource: jest.fn(async (track: { uri: string }) => ({ uri: track.uri })),
  waitForPlayerReady: jest.fn(async () => true),
  warmUpcomingTrackUris: jest.fn(),
}));

const mockInvalidate = invalidateCachedAudioUri as jest.Mock;
const mockCacheEnabled = isAudioLocalCacheEnabled as jest.Mock;
const mockPeek = peekCachedAudioUri as jest.Mock;
const mockPeekNative = peekNativeCachedAudioUri as jest.Mock;
const mockResolveCached = resolveCachedAudioUri as jest.Mock;
const mockIsLocal = isLocalPlaybackUri as jest.Mock;
const mockPreload = preloadTrackUri as jest.Mock;
const mockResolveSource = resolveTrackSource as jest.Mock;
const mockReady = waitForPlayerReady as jest.Mock;
const mockWarm = warmUpcomingTrackUris as jest.Mock;

type FakePlayer = { replace: jest.Mock; pause: jest.Mock; play: jest.Mock; name: string };

const fakePlayer = (name: string): FakePlayer => ({
  name,
  replace: jest.fn(),
  pause: jest.fn(),
  play: jest.fn(),
});

const track = (id: string, over: Partial<AudioTrack> = {}): AudioTrack =>
  ({ id, title: id, uri: `https://cdn.example/${id}.mp3`, ...over }) as AudioTrack;

const ttsTrack = (id: string): AudioTrack =>
  ({ id, title: id, uri: "", ttsPlayback: { text: "Hello", lang: "en" } }) as AudioTrack;

function setup() {
  const players: [FakePlayer, FakePlayer] = [fakePlayer("A"), fakePlayer("B")];
  const engine = {
    playersRef: { current: players as unknown as [AudioPlayer, AudioPlayer] },
    activeSlotRef: { current: 0 as PlayerSlot },
    stagedTrackIdRef: { current: [null, null] as [string | null, string | null] },
    preloadTokenRef: { current: 0 },
    playbackEpochRef: { current: 1 },
    getIdleSlot: () => (engine.activeSlotRef.current === 0 ? 1 : 0) as PlayerSlot,
  } as unknown as DoubleBufferedPlayers;
  const applyRateVolume = jest.fn();
  const syncLockScreenForTrack = jest.fn();
  const pendingSeekRef = { current: null as number | null };
  return {
    players,
    engine,
    applyRateVolume,
    syncLockScreenForTrack,
    pendingSeekRef,
    hook: renderHook(() =>
      useTrackLoader({ engine, applyRateVolume, syncLockScreenForTrack, pendingSeekRef }),
    ),
  };
}

/** The loader's timeout for a local (cached) source to report loaded. */
const LOCAL_WATCH_MS = 4000;

/** Settles the fire-and-forget async chains inside the loader. */
async function settle() {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCacheEnabled.mockReturnValue(true);
  mockPeek.mockReturnValue(null);
  mockPeekNative.mockResolvedValue(null);
  mockResolveCached.mockImplementation(async (uri: string) => uri);
  mockReady.mockResolvedValue(true);
  mockInvalidate.mockResolvedValue(undefined);
  mockResolveSource.mockImplementation(async (t: { uri: string }) => ({ uri: t.uri }));
});

describe("stageNext", () => {
  const onPlatform = usePlatformSwitch();

  it("stages a native track into the idle player, paused", async () => {
    onPlatform({ OS: "ios" });
    const { hook, players, engine, applyRateVolume } = setup();
    const { result } = await hook;
    const tracks = [track("a"), track("b")];
    await act(async () => result.current.stageNext(tracks, 1));
    await settle();
    expect(mockWarm).toHaveBeenCalledWith(tracks, 1);
    expect(mockResolveSource).toHaveBeenCalledWith(tracks[1]);
    expect(players[1].replace).toHaveBeenCalledWith({ uri: "https://cdn.example/b.mp3" });
    expect(players[1].pause).toHaveBeenCalled();
    expect(applyRateVolume).toHaveBeenCalledWith(players[1]);
    expect(engine.stagedTrackIdRef.current).toEqual([null, "b"]);
  });

  it("does nothing more when the track is already staged", async () => {
    onPlatform({ OS: "ios" });
    const { hook, players, engine } = setup();
    engine.stagedTrackIdRef.current[1] = "b";
    const { result } = await hook;
    await act(async () => result.current.stageNext([track("a"), track("b")], 1));
    await settle();
    expect(players[1].replace).not.toHaveBeenCalled();
    expect(engine.stagedTrackIdRef.current[1]).toBe("b");
  });

  it("clears the idle slot past the end of the queue or for a TTS track", async () => {
    const { hook, engine } = setup();
    engine.stagedTrackIdRef.current[1] = "old";
    const { result } = await hook;
    await act(async () => result.current.stageNext([track("a")], 1));
    expect(engine.stagedTrackIdRef.current[1]).toBeNull();
    engine.stagedTrackIdRef.current[1] = "old";
    await act(async () => result.current.stageNext([track("a"), ttsTrack("t")], 1));
    expect(engine.stagedTrackIdRef.current[1]).toBeNull();
  });

  it("stages a bundled source as is", async () => {
    const { hook, players } = setup();
    const { result } = await hook;
    await act(async () => result.current.stageNext([track("a"), track("b", { source: 42 })], 1));
    await settle();
    expect(players[1].replace).toHaveBeenCalledWith(42);
  });

  it("streams the remote URL when the local cache is off", async () => {
    mockCacheEnabled.mockReturnValue(false);
    const { hook, players } = setup();
    const { result } = await hook;
    await act(async () => result.current.stageNext([track("a"), track("b")], 1));
    await settle();
    expect(players[1].replace).toHaveBeenCalledWith({ uri: "https://cdn.example/b.mp3" });
    expect(mockResolveSource).not.toHaveBeenCalled();
  });

  it("web: prefers the session blob, else resolves (falling back to the remote URL)", async () => {
    onPlatform({ OS: "web" });
    const { hook, players } = setup();
    const { result } = await hook;

    mockPeek.mockReturnValueOnce("blob:b");
    await act(async () => result.current.stageNext([track("a"), track("b")], 1));
    await settle();
    expect(mockPreload).toHaveBeenLastCalledWith("blob:b");
    expect(players[1].replace).toHaveBeenLastCalledWith({ uri: "blob:b" });

    mockResolveCached.mockRejectedValueOnce(new Error("quota"));
    await act(async () => result.current.stageNext([track("a"), track("c")], 1));
    await settle();
    expect(players[1].replace).toHaveBeenLastCalledWith({ uri: "https://cdn.example/c.mp3" });
  });

  it("drops a staging overtaken by a newer one before the source resolved", async () => {
    onPlatform({ OS: "ios" });
    let release: (v: { uri: string }) => void = () => undefined;
    mockResolveSource.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { hook, players, engine } = setup();
    const { result } = await hook;
    await act(async () => result.current.stageNext([track("a"), track("b")], 1));
    await act(async () => result.current.stageNext([track("a"), track("c")], 1));
    await settle();
    release({ uri: "late" });
    await settle();
    expect(players[1].replace.mock.calls.map(([s]) => s)).toEqual([
      { uri: "https://cdn.example/c.mp3" },
    ]);
    expect(engine.stagedTrackIdRef.current[1]).toBe("c");
  });

  it("drops a staging overtaken while the player was getting ready", async () => {
    let release: (ready: boolean) => void = () => undefined;
    mockReady.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { hook, engine } = setup();
    const { result } = await hook;
    await act(async () => result.current.stageNext([track("a"), track("b")], 1));
    await settle();
    engine.preloadTokenRef.current += 1;
    release(true);
    await settle();
    expect(engine.stagedTrackIdRef.current[1]).toBeNull();
  });

  it("leaves the slot unstaged when the player never gets ready or throws", async () => {
    const { hook, engine, players } = setup();
    const { result } = await hook;
    mockReady.mockResolvedValueOnce(false);
    await act(async () => result.current.stageNext([track("a"), track("b")], 1));
    await settle();
    expect(engine.stagedTrackIdRef.current[1]).toBeNull();

    players[1].replace.mockImplementationOnce(() => {
      throw new Error("decoder");
    });
    await act(async () => result.current.stageNext([track("a"), track("c")], 1));
    await settle();
    expect(engine.stagedTrackIdRef.current[1]).toBeNull();
  });
});

describe("loadFileTrack", () => {
  const onPlatform = usePlatformSwitch();

  it("ignores an index past the queue", async () => {
    const { hook, players } = setup();
    const { result } = await hook;
    await act(async () => result.current.loadFileTrack([track("a")], 3, 1));
    await settle();
    expect(players[0].replace).not.toHaveBeenCalled();
  });

  it("plays a bundled source, sets the clip seek, syncs the lock screen and stages the next", async () => {
    const { hook, players, engine, pendingSeekRef, syncLockScreenForTrack, applyRateVolume } =
      setup();
    const { result } = await hook;
    const tracks = [track("a", { source: 7, clipStart: 12 }), track("b")];
    await act(async () => result.current.loadFileTrack(tracks, 0, 1));
    expect(pendingSeekRef.current).toBe(12);
    expect(players[0].replace).toHaveBeenCalledWith(7);
    expect(applyRateVolume).toHaveBeenCalledWith(players[0]);
    expect(players[0].play).toHaveBeenCalled();
    expect(engine.stagedTrackIdRef.current[0]).toBe("a");
    expect(syncLockScreenForTrack).toHaveBeenCalledWith(players[0], tracks[0], 0, tracks);
    expect(mockWarm).toHaveBeenCalledWith(tracks, 1);
  });

  it("does not set a seek for a zero clip start", async () => {
    const { hook, pendingSeekRef } = setup();
    const { result } = await hook;
    await act(async () =>
      result.current.loadFileTrack([track("a", { source: 7, clipStart: 0 })], 0, 1),
    );
    expect(pendingSeekRef.current).toBeNull();
  });

  it("falls back to the remote URL when a bundled source is rejected", async () => {
    mockCacheEnabled.mockReturnValue(false);
    const { hook, players } = setup();
    players[0].replace.mockImplementationOnce(() => {
      throw new Error("bad asset");
    });
    const { result } = await hook;
    await act(async () => result.current.loadFileTrack([track("a", { source: 7 })], 0, 1));
    expect(players[0].replace.mock.calls.map(([s]) => s)).toEqual([
      7,
      { uri: "https://cdn.example/a.mp3" },
    ]);
  });

  it("stops when a rejected bundled source has no remote URL", async () => {
    const { hook, players } = setup();
    players[0].replace.mockImplementationOnce(() => {
      throw new Error("bad asset");
    });
    const { result } = await hook;
    await act(async () => result.current.loadFileTrack([track("a", { source: 7, uri: "" })], 0, 1));
    await settle();
    expect(players[0].replace).toHaveBeenCalledTimes(1);
  });

  it("a stale load (newer epoch) never touches the player", async () => {
    mockCacheEnabled.mockReturnValue(false);
    const { hook, players } = setup();
    const { result } = await hook;
    await act(async () => result.current.loadFileTrack([track("a", { source: 7 })], 0, 0));
    expect(players[0].replace).not.toHaveBeenCalled();
  });

  describe("web", () => {
    it("streams and warms the cache when nothing is cached", async () => {
      onPlatform({ OS: "web" });
      mockResolveCached.mockRejectedValueOnce(new Error("quota"));
      const { hook, players } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      expect(players[0].replace).toHaveBeenCalledWith({ uri: "https://cdn.example/a.mp3" });
      expect(mockResolveCached).toHaveBeenCalledWith("https://cdn.example/a.mp3");
    });

    it("plays the cached blob and keeps it when it loads", async () => {
      onPlatform({ OS: "web" });
      mockPeek.mockReturnValue("blob:a");
      const { hook, players } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      expect(mockReady).toHaveBeenCalledWith(players[0], 4000);
      expect(players[0].replace.mock.calls.map(([s]) => s)).toEqual([{ uri: "blob:a" }]);
      expect(mockInvalidate).not.toHaveBeenCalled();
    });

    it("drops a cached blob that never loads and streams the remote URL", async () => {
      onPlatform({ OS: "web" });
      mockPeek.mockReturnValue("blob:a");
      mockReady.mockResolvedValueOnce(false);
      mockInvalidate.mockRejectedValueOnce(new Error("locked"));
      const { hook, players } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      expect(mockInvalidate).toHaveBeenCalledWith("https://cdn.example/a.mp3");
      expect(players[0].replace.mock.calls.map(([s]) => s)).toEqual([
        { uri: "blob:a" },
        { uri: "https://cdn.example/a.mp3" },
      ]);
    });

    it("keeps the new track when the slot changed hands while waiting", async () => {
      onPlatform({ OS: "web" });
      mockPeek.mockReturnValue("blob:a");
      let release: (ready: boolean) => void = () => undefined;
      mockReady.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      const { hook, players, engine } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      engine.stagedTrackIdRef.current[0] = "other";
      release(false);
      await settle();
      expect(mockInvalidate).not.toHaveBeenCalled();
      expect(players[0].replace).toHaveBeenCalledTimes(1);
    });

    it("keeps the new track when the slot changed hands during the cache invalidation", async () => {
      onPlatform({ OS: "web" });
      mockPeek.mockReturnValue("blob:a");
      mockReady.mockResolvedValueOnce(false);
      const { hook, players, engine } = setup();
      mockInvalidate.mockImplementationOnce(async () => {
        engine.activeSlotRef.current = 1;
      });
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      expect(mockInvalidate).toHaveBeenCalled();
      expect(players[0].replace).toHaveBeenCalledTimes(1);
      expect(players[1].replace).not.toHaveBeenCalled();
    });

    it("does not watch a cached copy of a non-http track", async () => {
      onPlatform({ OS: "web" });
      mockPeek.mockReturnValue("blob:a");
      const { hook } = setup();
      const { result } = await hook;
      await act(async () =>
        result.current.loadFileTrack([track("a", { uri: "asset://bundled/a.mp3" })], 0, 1),
      );
      await settle();
      expect(mockReady).not.toHaveBeenCalled();
    });

    it("does not watch a remote (non-local) cache hit", async () => {
      onPlatform({ OS: "web" });
      mockPeek.mockReturnValue("https://mirror.example/a.mp3");
      const { hook } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      expect(mockIsLocal).toHaveBeenCalledWith("https://mirror.example/a.mp3");
      expect(mockReady).not.toHaveBeenCalledWith(expect.anything(), LOCAL_WATCH_MS);
      expect(mockInvalidate).not.toHaveBeenCalled();
    });

    it("falls back to the remote URL when the cached copy is rejected outright", async () => {
      onPlatform({ OS: "web" });
      mockPeek.mockReturnValue("blob:a");
      const { hook, players } = setup();
      players[0].replace.mockImplementationOnce(() => {
        throw new Error("bad blob");
      });
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      expect(players[0].replace.mock.calls.map(([s]) => s)).toEqual([
        { uri: "blob:a" },
        { uri: "https://cdn.example/a.mp3" },
      ]);
      expect(mockReady).not.toHaveBeenCalledWith(expect.anything(), LOCAL_WATCH_MS);
    });
  });

  describe("native", () => {
    it("plays the local cache copy when present", async () => {
      onPlatform({ OS: "android" });
      mockPeekNative.mockResolvedValue("file:///cache/a.mp3");
      const { hook, players } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      expect(players[0].replace).toHaveBeenCalledWith({ uri: "file:///cache/a.mp3" });
      expect(mockResolveCached).not.toHaveBeenCalled();
    });

    it("streams and warms the cache on a miss or a failed lookup", async () => {
      onPlatform({ OS: "android" });
      mockResolveCached.mockRejectedValue(new Error("disk full"));
      const { hook, players } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      mockPeekNative.mockRejectedValueOnce(new Error("io"));
      await act(async () => result.current.loadFileTrack([track("b")], 0, 1));
      await settle();
      expect(players[0].replace.mock.calls.map(([s]) => s)).toEqual([
        { uri: "https://cdn.example/a.mp3" },
        { uri: "https://cdn.example/b.mp3" },
      ]);
      expect(mockResolveCached).toHaveBeenCalledTimes(2);
    });

    it("gives a streamed clip the connection until it can play, then stages and caches", async () => {
      onPlatform({ OS: "ios" });
      let release: (ready: boolean) => void = () => undefined;
      mockReady.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      const { hook, players } = setup();
      const { result } = await hook;
      const tracks = [track("a"), track("b")];
      await act(async () => result.current.loadFileTrack(tracks, 0, 1));
      await settle();
      expect(players[0].replace).toHaveBeenCalledWith({ uri: "https://cdn.example/a.mp3" });
      expect(mockReady).toHaveBeenCalledWith(players[0]);
      // Nothing else downloads while the first ayah buffers.
      expect(mockWarm).not.toHaveBeenCalled();
      expect(mockResolveCached).not.toHaveBeenCalled();
      expect(mockResolveSource).not.toHaveBeenCalled();

      await act(async () => release(true));
      await settle();
      expect(mockResolveCached).toHaveBeenCalledWith("https://cdn.example/a.mp3");
      expect(mockWarm).toHaveBeenCalledWith(tracks, 1);
      expect(players[1].replace).toHaveBeenCalledWith({ uri: "https://cdn.example/b.mp3" });
    });

    it("still stages the next clip when the stream never reports ready", async () => {
      onPlatform({ OS: "ios" });
      mockReady.mockResolvedValueOnce(false);
      const { hook } = setup();
      const { result } = await hook;
      const tracks = [track("a"), track("b")];
      await act(async () => result.current.loadFileTrack(tracks, 0, 1));
      await settle();
      expect(mockWarm).toHaveBeenCalledWith(tracks, 1);
    });

    it("skips the deferred staging when a newer load took over meanwhile", async () => {
      onPlatform({ OS: "ios" });
      let release: (ready: boolean) => void = () => undefined;
      mockReady.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      const { hook, engine } = setup();
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a"), track("b")], 0, 1));
      await settle();
      engine.playbackEpochRef.current = 2;
      await act(async () => release(true));
      await settle();
      expect(mockWarm).not.toHaveBeenCalled();
      expect(mockResolveCached).not.toHaveBeenCalled();
    });

    it("stages the next clip right away after a local cache hit", async () => {
      onPlatform({ OS: "ios" });
      mockPeekNative.mockResolvedValue("file:///cache/a.mp3");
      mockReady.mockImplementation(() => new Promise(() => undefined));
      const { hook } = setup();
      const { result } = await hook;
      const tracks = [track("a"), track("b")];
      await act(async () => result.current.loadFileTrack(tracks, 0, 1));
      await settle();
      expect(mockWarm).toHaveBeenCalledWith(tracks, 1);
    });

    it("drops the load when a newer track started during the cache lookup", async () => {
      onPlatform({ OS: "android" });
      const { hook, players, engine } = setup();
      mockPeekNative.mockImplementationOnce(async () => {
        engine.playbackEpochRef.current = 2;
        return "file:///cache/a.mp3";
      });
      mockPeekNative.mockImplementationOnce(async () => {
        engine.playbackEpochRef.current = 3;
        throw new Error("io");
      });
      const { result } = await hook;
      await act(async () => result.current.loadFileTrack([track("a")], 0, 1));
      await settle();
      await act(async () => result.current.loadFileTrack([track("b")], 0, 2));
      await settle();
      expect(players[0].replace).not.toHaveBeenCalled();
    });
  });
});
