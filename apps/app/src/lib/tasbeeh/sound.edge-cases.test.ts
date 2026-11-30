import { act } from "@testing-library/react-native";

import { PLAYBACK_AUDIO_MODE } from "@/lib/audio-session-mode";
import { defined } from "@/test-support/assert";
import { deferred } from "@/test-support/async";
import { usePlatformSwitch } from "@/test-support/platform";

import {
  applyTasbeehAudioMode,
  createTasbeehSoundEngine,
  loadTasbeehAudioDeps,
  POOL_SIZES,
  type PooledPlayer,
  previewTasbeehSound,
  TASBEEH_AUDIO_MODE,
  type TasbeehAudioDeps,
} from "./sound";
import { TASBEEH_SOUND_PACKS } from "./sound-packs";

type FakePlayer = PooledPlayer & {
  source: number;
  seekTo: jest.Mock;
  play: jest.Mock;
  emit?: (status: { didJustFinish?: boolean }) => void;
};

const FILES = Object.fromEntries(
  TASBEEH_SOUND_PACKS.map((pack, i) => [
    pack,
    { bead: i * 10 + 1, spacer: i * 10 + 2, complete: i * 10 + 3 },
  ]),
) as TasbeehAudioDeps["files"];

/** Deps whose players are customised per test (`make` returns the extra fields). */
function fakeDeps(make: (source: number, index: number) => Partial<FakePlayer> = () => ({})) {
  const players: FakePlayer[] = [];
  const deps: TasbeehAudioDeps = {
    createAudioPlayer: (source) => {
      const player: FakePlayer = {
        source,
        volume: 1,
        seekTo: jest.fn().mockResolvedValue(undefined),
        play: jest.fn(),
        ...make(source, players.length),
      };
      players.push(player);
      return player;
    },
    setAudioModeAsync: jest.fn().mockResolvedValue(undefined),
    files: FILES,
  };
  const beads = () => players.filter((p) => p.source === FILES.stone.bead);
  return { deps, players, beads };
}

/** Uses every bead player once so the next click reuses player 0. */
function wrapBeadPool(engine: ReturnType<typeof createTasbeehSoundEngine>) {
  for (let i = 0; i < POOL_SIZES.bead; i++) engine.play("bead", i * 100);
}

describe("tasbeeh sound engine — rewinds", () => {
  it("replays at once when the seek is synchronous", () => {
    const { deps, beads } = fakeDeps(() => ({ seekTo: jest.fn(() => undefined) }));
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    wrapBeadPool(engine);
    expect(engine.play("bead", 10_000)).toBe(true);
    expect(beads()[0]?.seekTo).toHaveBeenCalledWith(0);
    expect(beads()[0]?.play).toHaveBeenCalledTimes(2);
  });

  it("still plays when the seek throws", () => {
    const { deps, beads } = fakeDeps(() => ({
      seekTo: jest.fn(() => {
        throw new Error("not loaded");
      }),
    }));
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    wrapBeadPool(engine);
    expect(engine.play("bead", 10_000)).toBe(true);
    expect(beads()[0]?.play).toHaveBeenCalledTimes(2);
  });

  it("still starts the click when the rewind fails", async () => {
    const seek = deferred<void>();
    const { deps, beads } = fakeDeps((_source, index) =>
      index === 0 ? { seekTo: jest.fn(() => seek.promise) } : {},
    );
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    wrapBeadPool(engine);
    engine.play("bead", 10_000);
    expect(beads()[0]?.play).toHaveBeenCalledTimes(1);
    await act(async () => seek.reject(new Error("seek failed")));
    expect(beads()[0]?.play).toHaveBeenCalledTimes(2);
  });

  it("lets a newer rewind supersede an older one, whether it lands or fails", async () => {
    const seeks = [deferred<void>(), deferred<void>(), deferred<void>(), deferred<void>()];
    let emit: (status: { didJustFinish?: boolean }) => void = () => {};
    const { deps, beads } = fakeDeps((_source, index) => {
      if (index !== 0) return {};
      let call = 0;
      return {
        seekTo: jest.fn(() => seeks[call++]?.promise),
        addListener: (_event, listener) => {
          emit = listener;
          return { remove: jest.fn() };
        },
      };
    });
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    const bead0 = defined(beads()[0], "bead player 0");
    wrapBeadPool(engine);
    engine.play("bead", 10_000); // rewind #1, click waits for it
    emit({ didJustFinish: true }); // rewind #2 replaces #1
    await act(async () => seeks[0]?.resolve());
    expect(bead0.play).toHaveBeenCalledTimes(2);
    await act(async () => seeks[1]?.resolve());

    emit({ didJustFinish: true }); // rewind #3
    emit({ didJustFinish: true }); // rewind #4 replaces #3
    await act(async () => seeks[2]?.reject(new Error("stale")));
    await act(async () => seeks[3]?.resolve());
    expect(bead0.seekTo).toHaveBeenCalledTimes(4);
    // #4 landed: the next reuse of player 0 starts without another seek.
    for (let i = 1; i < POOL_SIZES.bead; i++) engine.play("bead", 20_000 + i * 100);
    engine.play("bead", 30_000);
    expect(bead0.seekTo).toHaveBeenCalledTimes(4);
    expect(bead0.play).toHaveBeenCalledTimes(3);
  });

  it("does not start a pending click once the engine is released", async () => {
    const seek = deferred<void>();
    const { deps, beads } = fakeDeps((_source, index) =>
      index === 0 ? { seekTo: jest.fn(() => seek.promise) } : {},
    );
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    wrapBeadPool(engine);
    engine.play("bead", 10_000);
    engine.release();
    await act(async () => seek.resolve());
    expect(beads()[0]?.play).toHaveBeenCalledTimes(1);
    expect(engine.play("bead", 20_000)).toBe(false);
  });
});

describe("tasbeeh sound engine — status events", () => {
  it("re-arms only on a finished click and never after release", async () => {
    const listeners: ((status: { didJustFinish?: boolean }) => void)[] = [];
    const { deps, beads } = fakeDeps(() => ({
      addListener: (_event, listener) => {
        listeners.push(listener);
        return { remove: jest.fn() };
      },
    }));
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    const bead0 = defined(beads()[0], "bead player 0");
    const emit = defined(listeners[0], "bead player 0 listener");
    engine.play("bead", 0);
    await act(async () => emit({}));
    expect(bead0.seekTo).not.toHaveBeenCalled();
    engine.release();
    await act(async () => emit({ didJustFinish: true }));
    expect(bead0.seekTo).not.toHaveBeenCalled();
  });

  it("keeps a player whose listener cannot be added and drops one that fails to load", () => {
    let created = 0;
    const { deps, players } = fakeDeps(() => ({
      addListener: () => {
        throw new Error("no events");
      },
    }));
    const create = deps.createAudioPlayer;
    deps.createAudioPlayer = (source) => {
      created += 1;
      if (created === 1) throw new Error("load failed");
      return create(source);
    };
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    const total = POOL_SIZES.bead + POOL_SIZES.spacer + POOL_SIZES.complete;
    expect(players).toHaveLength(total - 1);
    expect(engine.play("bead", 0)).toBe(true);
  });
});

describe("tasbeeh sound engine — release", () => {
  it("falls back to release() for players without remove() and tolerates failures", () => {
    const release = jest.fn();
    const { deps, players } = fakeDeps((_source, index) => {
      if (index === 0) return { release };
      if (index === 1) {
        return {
          addListener: () => ({
            remove: () => {
              throw new Error("gone");
            },
          }),
          remove: () => {
            throw new Error("gone");
          },
        };
      }
      return { remove: jest.fn() };
    });
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    expect(() => engine.release()).not.toThrow();
    expect(release).toHaveBeenCalledTimes(1);
    expect(players[2]?.remove).toHaveBeenCalledTimes(1);
  });

  it("swallows a play() failure", () => {
    const { deps } = fakeDeps(() => ({
      play: jest.fn(() => {
        throw new Error("decoder");
      }),
    }));
    const engine = createTasbeehSoundEngine(deps, "stone", 1);
    expect(engine.play("complete", 0)).toBe(true);
  });

  it("refuses to play a kind whose pool is empty", () => {
    const { deps } = fakeDeps();
    deps.createAudioPlayer = () => {
      throw new Error("no audio");
    };
    expect(createTasbeehSoundEngine(deps, "stone", 1).play("bead", 0)).toBe(false);
  });
});

describe("applyTasbeehAudioMode", () => {
  const onPlatform = usePlatformSwitch();

  it("does nothing on web", async () => {
    onPlatform({ OS: "web" });
    const setAudioModeAsync = jest.fn();
    await applyTasbeehAudioMode({ setAudioModeAsync }, true);
    expect(setAudioModeAsync).not.toHaveBeenCalled();
  });

  it("sets the counting / playback session and never throws", async () => {
    onPlatform({ OS: "ios" });
    const setAudioModeAsync = jest
      .fn<Promise<void>, [unknown]>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("busy"));
    await applyTasbeehAudioMode({ setAudioModeAsync }, true);
    await expect(applyTasbeehAudioMode({ setAudioModeAsync }, false)).resolves.toBeUndefined();
    expect(setAudioModeAsync.mock.calls).toEqual([[TASBEEH_AUDIO_MODE], [PLAYBACK_AUDIO_MODE]]);
  });
});

describe("previewTasbeehSound", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("resolves false when audio is unavailable", async () => {
    await expect(previewTasbeehSound("stone", 1, async () => null)).resolves.toBe(false);
    // Default loader: the Jest `expo-audio` stub has no player API.
    await expect(previewTasbeehSound("stone", 1)).resolves.toBe(false);
  });

  it("plays a bead then a spacer click and releases the engine", async () => {
    jest.useFakeTimers();
    const remove = jest.fn();
    const { deps, players } = fakeDeps(() => ({ remove }));
    await expect(previewTasbeehSound("stone", 0.4, async () => deps)).resolves.toBe(true);
    const played = (kind: "bead" | "spacer") =>
      players.filter((p) => p.source === FILES.stone[kind] && p.play.mock.calls.length > 0);
    expect(played("bead")).toHaveLength(1);
    expect(played("spacer")).toHaveLength(0);
    jest.advanceTimersByTime(260);
    expect(played("spacer")).toHaveLength(1);
    expect(remove).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(remove).toHaveBeenCalledTimes(players.length);
  });
});

describe("loadTasbeehAudioDeps", () => {
  afterEach(() => {
    jest.dontMock("expo-audio");
    jest.dontMock("./sound-files");
  });

  it("returns null under the default Jest expo-audio stub", async () => {
    await expect(loadTasbeehAudioDeps()).resolves.toBeNull();
  });

  function load(audio: () => Record<string, unknown>): Promise<TasbeehAudioDeps | null> {
    jest.resetModules();
    jest.doMock("expo-audio", audio);
    jest.doMock("./sound-files", () => ({ TASBEEH_SOUND_FILES: FILES }));
    return (require("./sound") as typeof import("./sound")).loadTasbeehAudioDeps();
  }

  it("wraps expo-audio and the bundled files", async () => {
    const createAudioPlayer = jest.fn(() => ({ volume: 1 }));
    const setAudioModeAsync = jest.fn();
    const deps = await load(() => ({ __esModule: true, createAudioPlayer, setAudioModeAsync }));
    expect(deps?.files).toBe(FILES);
    expect(deps?.setAudioModeAsync).toBe(setAudioModeAsync);
    expect(deps?.createAudioPlayer(7)).toEqual({ volume: 1 });
    expect(createAudioPlayer).toHaveBeenCalledWith(7);
  });

  it("returns null when expo-audio has no player API or fails to load", async () => {
    await expect(load(() => ({ __esModule: true }))).resolves.toBeNull();
    await expect(
      load(() => {
        throw new Error("native module missing");
      }),
    ).resolves.toBeNull();
  });
});
