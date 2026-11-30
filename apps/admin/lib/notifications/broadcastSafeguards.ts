/**
 * Large-broadcast safeguard (ADM-17): above a recipient threshold the sender
 * must type the exact audience size before Confirm enables, and the server
 * re-checks that number against its own count at send time. Pure and
 * dependency-free so the wizard and the server action share it.
 */

/**
 * Default recipient threshold. Override with `ADMIN_BROADCAST_CONFIRM_THRESHOLD`
 * (parsed in `lib/env.ts`, which falls back to this value).
 */
export const LARGE_BROADCAST_THRESHOLD_DEFAULT = 1_000;

/**
 * Allowed drift between the typed number and the server's count at send time:
 * the audience can change between the wizard's preview and the send (sign-ups,
 * new push tokens, accounts closed). max(10 users, 2 %). Anything beyond that is
 * rejected and the sender must re-preview and type the new number.
 */
export function largeBroadcastTolerance(serverCount: number): number {
  return Math.max(10, Math.ceil(Math.max(0, serverCount) * 0.02));
}

/** Typed confirmation is required when the audience is strictly above the threshold. */
export function requiresTypedConfirmation(audienceCount: number, threshold: number): boolean {
  return audienceCount > threshold;
}

/** The sender's typed number ("12,345", "12 345" or "12345"), or null when it isn't one. */
export function parseTypedAudience(raw: string): number | null {
  const digits = raw.replace(/[\s,._']/g, "");
  if (!/^\d{1,9}$/.test(digits)) return null;
  return Number(digits);
}

/** Client check: Confirm enables only when the exact previewed number was typed. */
export function typedConfirmationMatches(raw: string, audienceCount: number): boolean {
  return parseTypedAudience(raw) === audienceCount;
}

export type TypedConfirmationCheck =
  | { required: false }
  | { required: true; ok: true; typed: number; tolerance: number }
  | { required: true; ok: false; typed: number | null; tolerance: number };

/** Server check at send time against the server's own fresh audience count. */
export function checkTypedConfirmation(input: {
  serverCount: number;
  typed: number | null | undefined;
  threshold: number;
}): TypedConfirmationCheck {
  if (!requiresTypedConfirmation(input.serverCount, input.threshold)) return { required: false };
  const tolerance = largeBroadcastTolerance(input.serverCount);
  const typed = input.typed ?? null;
  if (typed == null || !Number.isSafeInteger(typed)) {
    return { required: true, ok: false, typed: null, tolerance };
  }
  return Math.abs(typed - input.serverCount) <= tolerance
    ? { required: true, ok: true, typed, tolerance }
    : { required: true, ok: false, typed, tolerance };
}
