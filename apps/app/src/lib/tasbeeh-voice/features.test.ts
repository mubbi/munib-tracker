import {
  extractVoicedFeatures,
  FEATURE_DIM,
  FEATURE_FRAME,
  normalizeInPlace,
  voicedSpan,
  withDeltas,
} from "./features";

describe("voice-pattern features — degenerate input", () => {
  it("has no frames (and no features) for audio shorter than one analysis frame", () => {
    expect(extractVoicedFeatures(new Float32Array(FEATURE_FRAME - 1))).toBeNull();
  });

  it("leaves an empty matrix alone when normalising", () => {
    const data = new Float32Array(0);
    normalizeInPlace(data, 0, FEATURE_DIM);
    expect(data).toHaveLength(0);
    expect(withDeltas(new Float32Array(0), 0)).toHaveLength(0);
  });

  it("finds no voiced span when no frame clears the floor margin", () => {
    // Voice between silences; an impossible floor margin leaves nothing voiced.
    const energy = new Float32Array([-90, -90, -90, -20, -20, -90, -90, -90]);
    expect(voicedSpan(energy)).toEqual({ start: 0, end: 8 });
    expect(voicedSpan(energy, { floorMarginDb: 100 })).toBeNull();
  });
});
