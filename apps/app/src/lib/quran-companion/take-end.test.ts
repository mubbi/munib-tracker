import { identityAlignment } from "./align-words";
import { type AyahPracticeState, createAyahState } from "./reduce-session";
import { DONE_QUIET_MS, LAST_WORD_QUIET_MS, shouldEndTake } from "./take-end";
import type { WordState } from "./types";

function ayah(states: WordState[], extra: Partial<AyahPracticeState> = {}): AyahPracticeState {
  return {
    ...createAyahState(
      1,
      states.map((_, i) => `w${i}`),
      identityAlignment(states.length),
    ),
    states,
    reached: true,
    ...extra,
  };
}

describe("shouldEndTake", () => {
  it("ends once every word is marked and the reciter is quiet", () => {
    const done = ayah(["matched", "uncertain", "confirmedMismatch"]);
    expect(shouldEndTake(done, DONE_QUIET_MS - 1, true)).toBe(false);
    expect(shouldEndTake(done, DONE_QUIET_MS, true)).toBe(true);
  });

  it("ends on a long quiet when the last word was said but not recognised", () => {
    const onLast = ayah(["matched", "matched", "upcoming"], { activeIndex: 2 });
    expect(shouldEndTake(onLast, LAST_WORD_QUIET_MS - 1, true)).toBe(false);
    expect(shouldEndTake(onLast, LAST_WORD_QUIET_MS, true)).toBe(true);
    // The words before it are marked, the cursor has not moved yet.
    expect(
      shouldEndTake(ayah(["matched", "uncertain", "upcoming"]), LAST_WORD_QUIET_MS, true),
    ).toBe(true);
  });

  it("never ends on a pause before the last word", () => {
    const midway = ayah(["matched", "upcoming", "upcoming"], { activeIndex: 1 });
    expect(shouldEndTake(midway, 60_000, true)).toBe(false);
  });

  it("needs a voice, an engine position and an aligned row", () => {
    const done = ayah(["matched"]);
    expect(shouldEndTake(done, 60_000, false)).toBe(false);
    expect(shouldEndTake({ ...done, reached: false }, 60_000, true)).toBe(false);
    expect(shouldEndTake({ ...done, alignment: null }, 60_000, true)).toBe(false);
    expect(shouldEndTake(undefined, 60_000, true)).toBe(false);
    expect(shouldEndTake(ayah([]), 60_000, true)).toBe(false);
  });
});
