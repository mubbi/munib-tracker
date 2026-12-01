import { createVoiceActivity } from "./voice-activity";

/** 100 ms of 16 kHz audio at a constant level. */
const chunk = (level: number) => new Float32Array(1600).fill(level);
const push = (voice: ReturnType<typeof createVoiceActivity>, level: number, times = 1) => {
  let last = false;
  for (let i = 0; i < times; i++) last = voice.push(chunk(level));
  return last;
};

describe("voice activity", () => {
  it("hears a voice over room tone and counts the quiet after it", () => {
    const voice = createVoiceActivity();
    expect(push(voice, 0.001, 3)).toBe(false);
    expect(voice.heardVoice()).toBe(false);
    expect(voice.silentMs()).toBe(300);
    expect(push(voice, 0.05, 5)).toBe(true);
    expect(voice.heardVoice()).toBe(true);
    expect(voice.silentMs()).toBe(0);
    expect(push(voice, 0.001, 4)).toBe(false);
    expect(voice.silentMs()).toBe(400);
  });

  it("registers a reciter who starts speaking at once", () => {
    const voice = createVoiceActivity();
    expect(push(voice, 0.05)).toBe(true);
  });

  it("follows a quiet microphone (no automatic gain)", () => {
    const voice = createVoiceActivity();
    push(voice, 0.0002, 3);
    expect(push(voice, 0.004)).toBe(true);
    expect(push(voice, 0.0002)).toBe(false);
  });

  it("ignores digital silence and empty chunks", () => {
    const voice = createVoiceActivity();
    expect(push(voice, 0, 5)).toBe(false);
    expect(voice.push(new Float32Array(0))).toBe(false);
    expect(voice.silentMs()).toBe(500);
  });

  it("still hears a soft drawn-out ending after minutes of unbroken recitation", () => {
    const voice = createVoiceActivity();
    push(voice, 0.001, 3);
    // Two minutes of recitation: loud, with the short dips speech always has.
    for (let second = 0; second < 120; second++) {
      push(voice, 0.08, 9);
      push(voice, 0.01);
    }
    // A madd tail at a fifth of the level is still the reciter's voice.
    expect(push(voice, 0.016)).toBe(true);
    expect(push(voice, 0.001)).toBe(false);
  });

  it("stops taking a steady loud room for a voice, and still hears a voice over it", () => {
    const voice = createVoiceActivity();
    // A fan from the first chunk: louder than the first floor guess, never dipping.
    push(voice, 0.02, 79);
    expect(voice.silentMs()).toBe(0);
    expect(push(voice, 0.02)).toBe(false);
    expect(push(voice, 0.02, 10)).toBe(false);
    expect(push(voice, 0.1)).toBe(true);
  });

  it("starts over on reset", () => {
    const voice = createVoiceActivity();
    push(voice, 0.05, 2);
    voice.reset();
    expect(voice.heardVoice()).toBe(false);
    expect(voice.silentMs()).toBe(0);
  });
});
