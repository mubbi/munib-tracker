import { TARGET_SAMPLE_RATE } from "./resample";

/**
 * "Is someone speaking right now?" from the capture's own PCM, so the practice
 * screen can show it is hearing the reciter before any word is recognised, and
 * can tell when they have stopped. Pure signal level — never recognition.
 *
 * Phones deliver very different input levels (iOS capture runs without automatic
 * gain), so the threshold follows the room: the quietest recent level is the
 * noise floor, and a chunk is voice when it is well above it. The floor is also
 * held well under the loudest level heard, so minutes of unbroken recitation
 * cannot lift it until a soft, drawn-out ending (madd) reads as silence. A
 * steady loud room (a fan, traffic) is told apart from a voice by being flat:
 * after {@link STEADY_MS} in which the level never moved by more than
 * {@link STEADY_RANGE}, that level becomes the floor. A voice rises and falls
 * far more than that within any few seconds.
 */

/** A chunk this many times louder than the noise floor is voice. */
const VOICE_OVER_FLOOR = 3;
/** Never treat anything below this RMS as voice (digital silence, hiss). */
const MIN_VOICE_RMS = 0.0008;
/** The first floor guess is capped, so starting to recite at once still registers. */
const START_FLOOR_CAP = 0.003;
/** How fast the floor creeps up when the room gets louder (per chunk). */
const FLOOR_RISE = 1.005;
/** The floor never rises past this share of the loudest recent level (voice ≥ ~1/7 of it). */
const FLOOR_MAX_OF_PEAK = 1 / 20;
/**
 * Sound this long at a flat level is the room, not a voice. Longer than the
 * longest held sound in recitation (a six-count madd, read slowly, is 5-6 s).
 */
const STEADY_MS = 8000;
/** "Flat": the quietest chunk is at least this share of the loudest. */
const STEADY_RANGE = 0.5;
/** The remembered peak fades slowly, so one shout does not set the scale for the take. */
const PEAK_DECAY = 0.999;

export type VoiceActivity = {
  /** Feed one chunk of 16 kHz mono PCM. Returns whether it holds voice. */
  push(pcm: Float32Array): boolean;
  /** Milliseconds of audio since voice was last heard (0 while speaking). */
  silentMs(): number;
  /** Voice has been heard at least once since the last reset. */
  heardVoice(): boolean;
  reset(): void;
};

export function createVoiceActivity(): VoiceActivity {
  let floor: number | null = null;
  let peak = 0;
  let samples = 0;
  let lastVoiceAt = -1;
  /** Quietest / loudest level, and audio covered, of the current flat stretch. */
  let steadyMin = Number.POSITIVE_INFINITY;
  let steadyMax = 0;
  let steadySamples = 0;
  const restartSteady = () => {
    steadyMin = Number.POSITIVE_INFINITY;
    steadyMax = 0;
    steadySamples = 0;
  };

  return {
    push(pcm) {
      if (!pcm.length) return false;
      let sum = 0;
      for (const x of pcm) sum += x * x;
      const rms = Math.sqrt(sum / pcm.length);
      samples += pcm.length;
      peak = Math.max(rms, peak * PEAK_DECAY);
      if (floor === null) floor = Math.min(rms, START_FLOOR_CAP);
      // Down at once (a pause shows the real floor).
      else if (rms < floor) floor = rms;
      // Up only slowly, and never past a small share of the loudest level: speech must not raise it.
      else floor = Math.max(floor, Math.min(floor * FLOOR_RISE, peak * FLOOR_MAX_OF_PEAK));
      let voiced = rms > Math.max(MIN_VOICE_RMS, floor * VOICE_OVER_FLOOR);
      if (voiced) {
        steadyMin = Math.min(steadyMin, rms);
        steadyMax = Math.max(steadyMax, rms);
        // The level moved: this is not a flat stretch — start measuring again from here.
        if (steadyMin < steadyMax * STEADY_RANGE) {
          restartSteady();
          steadyMin = rms;
          steadyMax = rms;
        }
        steadySamples += pcm.length;
        if (steadySamples >= (STEADY_MS / 1000) * TARGET_SAMPLE_RATE) {
          floor = steadyMin;
          voiced = rms > Math.max(MIN_VOICE_RMS, floor * VOICE_OVER_FLOOR);
        }
      }
      if (!voiced) restartSteady();
      if (voiced) lastVoiceAt = samples;
      return voiced;
    },
    silentMs() {
      const since = lastVoiceAt < 0 ? samples : samples - lastVoiceAt;
      return Math.round((since / TARGET_SAMPLE_RATE) * 1000);
    },
    heardVoice() {
      return lastVoiceAt >= 0;
    },
    reset() {
      floor = null;
      peak = 0;
      restartSteady();
      samples = 0;
      lastVoiceAt = -1;
    },
  };
}
