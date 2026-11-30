// Gapped cue file without `totalDurationSec`: exercises the between-cue and
// before-first-cue lookups the bundled (gapless) timeline never hits.
jest.mock("../../assets/data/names/names-complete-cues.json", () => ({
  version: 1,
  audioUri: "names.mp3",
  audioRepoSha: "sha",
  cues: [
    { id: "second", start: 3, end: 4 },
    { id: "first", start: 1, end: 2 },
  ],
}));

import { cueStartSec, nameIdAtCueTime } from "@/lib/names-complete-cues";

describe("names-complete-cues with a gapped timeline", () => {
  it("returns undefined before the first cue starts", () => {
    expect(nameIdAtCueTime(0.5)).toBeUndefined();
  });

  it("returns undefined in the silence between two cues", () => {
    expect(nameIdAtCueTime(2.5)).toBeUndefined();
  });

  it("sorts cues by start time", () => {
    expect(nameIdAtCueTime(1.5)).toBe("first");
    expect(nameIdAtCueTime(3.5)).toBe("second");
    expect(cueStartSec("second")).toBe(3);
  });

  it("falls back to the last cue's end when the file has no total duration", () => {
    expect(nameIdAtCueTime(4)).toBe("second");
    expect(nameIdAtCueTime(4.5)).toBeUndefined();
  });
});
