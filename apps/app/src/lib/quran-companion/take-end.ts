import type { AyahPracticeState } from "./reduce-session";

/**
 * When a practice take ends by itself, so the result appears as soon as the
 * reciter has finished the ayah instead of an open microphone (§7.4). "Quiet" is
 * the microphone level (`audio/voice-activity.ts`), never recognition.
 *
 * Measured on 44 correctly recited ayahs (2026-12-01): every take ended by
 * itself, none before the reciter's last sound, half within 0.7 s of it.
 */

/** Every word is marked and the reciter has been quiet this long: show the result. */
export const DONE_QUIET_MS = 400;
/**
 * The reciter is on the ayah's last word and has been quiet this long: end the
 * take even though that word was not recognised, so the result lists it as
 * missed. Only ever on the last word — a pause anywhere else never ends a take.
 */
export const LAST_WORD_QUIET_MS = 2500;

export function shouldEndTake(
  ayah: AyahPracticeState | undefined,
  quietMs: number,
  heardVoice: boolean,
): boolean {
  if (!ayah?.alignment || !ayah.reached || !ayah.states.length || !heardVoice) return false;
  const last = ayah.states.length - 1;
  if (ayah.states.every((state) => state !== "upcoming")) return quietMs >= DONE_QUIET_MS;
  const onLastWord =
    ayah.activeIndex === last || ayah.states.slice(0, last).every((state) => state !== "upcoming");
  return onLastWord && quietMs >= LAST_WORD_QUIET_MS;
}
