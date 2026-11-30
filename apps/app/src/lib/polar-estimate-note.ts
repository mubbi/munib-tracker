/**
 * The one line added to a nudge that fires off an estimated Salah time without
 * showing that time (muhasabah "Isha + 90", takbir after Salah, the
 * preferred-time reminder, the focus-lock window): "Based on an estimated Salah
 * time." Reminders that show the time say "(estimated)" in their title instead.
 * Polar regions only — see `docs/proofs/polar-salah-times.md` §8.
 */
export const ESTIMATE_NOTE_KEY = "polar.basedOnEstimate";

/** `body`, followed by the estimate note when `estimated`; unchanged otherwise. */
export function withEstimateNote(
  body: string,
  estimated: boolean,
  t: (key: string) => string,
): string {
  return estimated ? `${body} ${t(ESTIMATE_NOTE_KEY)}` : body;
}
