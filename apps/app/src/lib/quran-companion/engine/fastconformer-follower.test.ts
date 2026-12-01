import {
  READ_CLEAR,
  READ_OTHER,
  READ_SKIPPED,
  TOY_BLANK,
  TOY_ROWS,
  TOY_THRESHOLDS,
  TOY_VOCAB,
  toyLogprobs,
} from "@/test-support/quran-pronunciation";

import {
  COMMIT_AFTER_MS,
  createFastConformerFollower,
  type FollowerUpdate,
  RUN_EVERY_MS,
  WINDOW_MS,
} from "./fastconformer-follower";

const ASSETS = {
  json: {
    "vocab.json": TOY_VOCAB,
    "export_metadata.json": { blank_id: TOY_BLANK },
    "quran.json": TOY_ROWS,
  },
};
const SAMPLES_PER_MS = 16;
const audio = (ms: number) => new Float32Array(ms * SAMPLES_PER_MS);
/** Enough new audio to start one run. */
const TICK = audio(RUN_EVERY_MS);
const settle = () => new Promise((r) => setTimeout(r, 0));
const silence = (n: number) => Array.from({ length: n }, () => null);
/** "بسم ربك" read, then a pause: the reciter is not on the last word yet. */
const FIRST_TWO_THEN_PAUSE = [...READ_CLEAR.slice(0, 7), ...silence(4)];
/** The whole ayah, then a pause: during the take the last word counts as finished too. */
const ALL_THEN_PAUSE = [...READ_CLEAR, ...silence(4)];

function setup(frames: readonly (number | null)[] = READ_CLEAR) {
  const updates: FollowerUpdate[] = [];
  const errors: unknown[] = [];
  const run = jest.fn(async (_audio: Float32Array) => toyLogprobs(frames));
  const follower = createFastConformerFollower({
    runner: { run },
    assets: ASSETS,
    onUpdate: (update) => updates.push(update),
    onError: (error) => errors.push(error),
    calibration: { thresholds: TOY_THRESHOLDS, mode: "full" },
  });
  /** Every word's latest verdict, as the screen would hold it. */
  const verdicts = () => {
    const now = new Map<number, string>();
    for (const update of updates) {
      for (const { engineWord, verdict } of update.verdicts) now.set(engineWord, verdict);
    }
    return [...now].sort(([a], [b]) => a - b);
  };
  return { follower, run, updates, errors, verdicts };
}

describe("FastConformer follower (practice on a known ayah)", () => {
  it("judges a full reading: every word heard", async () => {
    const { follower, updates, verdicts } = setup(READ_CLEAR);
    expect(follower.start(5, 2)).toBe(true);
    follower.feed(TICK);
    await follower.stop();
    expect(verdicts()).toEqual([
      [0, "heard"],
      [1, "heard"],
      [2, "heard"],
    ]);
    expect(updates.at(-1)).toMatchObject({ surah: 5, ayah: 2, cursor: 2, totalWords: 3 });
  });

  it("flags a word that was left out as not said", async () => {
    const { follower, verdicts } = setup(READ_SKIPPED);
    follower.start(5, 2);
    follower.feed(TICK);
    await follower.stop();
    expect(verdicts()).toEqual([
      [0, "heard"],
      [1, "skipped"],
      [2, "heard"],
    ]);
  });

  it("during the take, shows a flag only once a second run agrees", async () => {
    // "بسم … قل" with the middle word left out, then a pause: all three are finished.
    const { follower, verdicts } = setup([...READ_SKIPPED, ...silence(4)]);
    follower.start(5, 2);
    follower.feed(TICK);
    await settle();
    expect(verdicts()).toEqual([
      [0, "heard"],
      [2, "heard"],
    ]);
    follower.feed(TICK);
    await settle();
    expect(verdicts()).toEqual([
      [0, "heard"],
      [1, "skipped"],
      [2, "heard"],
    ]);
    follower.reset();
  });

  it("during the take, judges finished words only and moves the cursor", async () => {
    const { follower, updates, verdicts } = setup(FIRST_TWO_THEN_PAUSE);
    follower.start(5, 2);
    follower.feed(TICK);
    await settle();
    expect(verdicts()).toEqual([
      [0, "heard"],
      [1, "heard"],
    ]);
    expect(updates.at(-1)?.cursor).toBe(2);
    follower.reset();
  });

  it("leaves the words after an early stop not reached", async () => {
    const { follower, verdicts } = setup(FIRST_TWO_THEN_PAUSE);
    follower.start(5, 2);
    follower.feed(TICK);
    await follower.stop();
    expect(verdicts()).toEqual([
      [0, "heard"],
      [1, "heard"],
    ]);
  });

  it("judges nothing when another passage is recited", async () => {
    const { follower, verdicts, updates } = setup(READ_OTHER);
    follower.start(5, 2);
    follower.feed(TICK);
    await follower.stop();
    expect(verdicts()).toEqual([]);
    expect(updates.at(-1)).toMatchObject({ cursor: 0 });
  });

  it("withdraws a word a later run no longer finds", async () => {
    const { follower, run, verdicts } = setup(ALL_THEN_PAUSE);
    follower.start(5, 2);
    follower.feed(TICK);
    await settle();
    expect(verdicts()).toHaveLength(3);
    // The whole take, read again at the end, only holds the first two words.
    run.mockResolvedValue(toyLogprobs(FIRST_TWO_THEN_PAUSE));
    follower.feed(TICK);
    await follower.stop();
    expect(verdicts()).toEqual([
      [0, "heard"],
      [1, "heard"],
      [2, "unheard"],
    ]);
  });

  it("uses the ayah as shown: no basmala in a surah's first ayah", async () => {
    const { follower, verdicts, updates } = setup(READ_CLEAR);
    // Toy 5:1 is "بسم" (the toy basmala) + "بسم ربك قل".
    expect(follower.words(5, 1)).toEqual(["بسم", "ربك", "قل"]);
    follower.start(5, 1);
    follower.feed(TICK);
    await follower.stop();
    expect(updates.at(-1)?.totalWords).toBe(3);
    expect(verdicts().map(([word]) => word)).toEqual([0, 1, 2]);
  });

  it("waits for enough new audio, and never runs the model twice at once", async () => {
    let release: () => void = () => {};
    const { follower, run } = setup();
    run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(toyLogprobs(READ_CLEAR));
        }),
    );
    follower.start(5, 2);
    follower.feed(audio(RUN_EVERY_MS / 2));
    expect(run).not.toHaveBeenCalled();
    follower.feed(audio(RUN_EVERY_MS / 2));
    expect(run).toHaveBeenCalledTimes(1);
    follower.feed(TICK);
    follower.feed(TICK);
    expect(run).toHaveBeenCalledTimes(1);
    release();
    await follower.stop();
    // One live run over what arrived meanwhile, then the end-of-take run: all of it both times.
    expect(run.mock.calls.slice(1).map(([samples]) => samples.length)).toEqual([
      3 * TICK.length,
      3 * TICK.length,
    ]);
  });

  it("commits settled words on a long take: their audio is dropped, their verdicts stay", async () => {
    const { follower, run, verdicts } = setup(ALL_THEN_PAUSE);
    follower.start(5, 2);
    follower.feed(TICK);
    await settle();
    expect(verdicts()).toHaveLength(3);
    // More than COMMIT_AFTER_MS held, and the three words ended long ago.
    follower.feed(audio(COMMIT_AFTER_MS));
    await settle();
    const runs = run.mock.calls.length;
    // Every word is committed, so later audio is not sent to the model at all.
    follower.feed(TICK);
    await follower.stop();
    expect(run).toHaveBeenCalledTimes(runs);
    expect(verdicts()).toEqual([
      [0, "heard"],
      [1, "heard"],
      [2, "heard"],
    ]);
  });

  it("caps the audio it holds when no word can be judged", async () => {
    const { follower, run, verdicts } = setup(silence(4));
    follower.start(5, 2);
    follower.feed(audio(WINDOW_MS + 1000));
    await follower.stop();
    expect(run.mock.calls.at(-1)?.[0]).toHaveLength(WINDOW_MS * SAMPLES_PER_MS);
    expect(verdicts()).toEqual([]);
  });

  it("drops a run that lands after the take was reset", async () => {
    let release: () => void = () => {};
    const { follower, run, updates } = setup();
    run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(toyLogprobs(READ_CLEAR));
        }),
    );
    follower.start(5, 2);
    follower.feed(TICK);
    follower.reset();
    release();
    await settle();
    expect(updates).toEqual([]);
  });

  it("reports a failed run once and ignores audio without a take", async () => {
    const { follower, run, errors, updates } = setup();
    follower.feed(TICK);
    expect(run).not.toHaveBeenCalled();
    run.mockRejectedValueOnce(new Error("ort failed"));
    follower.start(5, 2);
    follower.feed(TICK);
    await settle();
    expect(errors).toHaveLength(1);
    expect(updates).toEqual([]);
    follower.reset();
  });

  it("has no take for an ayah the corpus lacks", () => {
    const { follower } = setup();
    expect(follower.start(9, 9)).toBe(false);
    expect(follower.words(9, 9)).toEqual([]);
  });
});
