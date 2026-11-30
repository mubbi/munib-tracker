import { PRAYER_TIME_ESTIMATED_MARK } from "@/lib/prayer-times";

/**
 * D79 polar-region estimates on native surfaces (widgets, watches, Live Activity,
 * ongoing notification). One rule everywhere (docs/NATIVE_SURFACES.md → "Estimated
 * times"): the "≈" mark stays on the time string itself; surfaces with room add the
 * `strings.estimated` caption once; every spoken label says "(estimated)" in words;
 * a countdown toward an estimated time is marked too.
 */

/** English fallback of `strings.timeEstimated` (older snapshots, tests). */
export const TIME_ESTIMATED_FALLBACK = "{{time}} (estimated)";

/** "≈ in 2 h 5 min" — the countdown toward an estimated time. Idempotent. */
export function markEstimatedCountdown(label: string, estimated: boolean | undefined): string {
  if (!estimated || !label || label.startsWith(PRAYER_TIME_ESTIMATED_MARK)) return label;
  return `${PRAYER_TIME_ESTIMATED_MARK} ${label}`;
}

/**
 * "at ≈20:34 · Estimated" — a time line with the caption, for surfaces that draw
 * a JS-built string with room for it (Live Activity, ongoing notification).
 */
export function withEstimatedCaption(
  line: string,
  estimated: boolean | undefined,
  caption: string | undefined,
): string {
  if (!estimated || !line) return line;
  return `${line} · ${caption || "Estimated"}`;
}

/** The countdown without the "≈ " mark (spoken labels say "estimated" on the time instead). */
export function unmarkCountdown(label: string): string {
  return label.startsWith(`${PRAYER_TIME_ESTIMATED_MARK} `)
    ? label.slice(PRAYER_TIME_ESTIMATED_MARK.length + 1)
    : label;
}

/** Spoken form of a time: "20:34 (estimated)" for "≈20:34"; unchanged when not estimated. */
export function spokenEstimatedTime(
  time: string,
  estimated: boolean | undefined,
  template: string | undefined,
): string {
  if (!estimated) return time;
  const bare = time.replace(PRAYER_TIME_ESTIMATED_MARK, "").trim();
  return (template || TIME_ESTIMATED_FALLBACK).replace("{{time}}", bare);
}
