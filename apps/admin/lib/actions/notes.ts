import "server-only";

/** Admin notes on reports / contact messages (same order as canned-reply bodies). */
export const ADMIN_NOTES_MAX = 4000;

/** Trimmed notes, capped at {@link ADMIN_NOTES_MAX}; empty → `null`. */
export function normalizeAdminNotes(raw: string | null | undefined): string | null {
  const value = raw?.trim().slice(0, ADMIN_NOTES_MAX).trim();
  return value ? value : null;
}
