import { useMemo } from "react";

/** One part of a reader key — a primitive that names a version of module state. */
export type ReadKeyPart = string | number | boolean | null | undefined;

/**
 * Calls `get()` and returns its result. A reader is bound to a key: the hook
 * returns a reader with a new identity whenever the key changes.
 */
export interface KeyedRead {
  <T>(get: () => T): T;
  /** The key this reader is bound to. */
  readonly key: string;
}

/** Joins key parts into one reader key. */
export function readKey(parts: readonly ReadKeyPart[]): string {
  return parts.map(String).join("|");
}

/** Builds a reader bound to `key` (see {@link useKeyedRead}). */
export function createKeyedRead(key: string): KeyedRead {
  const read = <T>(get: () => T): T => get();
  return Object.assign(read, { key });
}

/**
 * Compiler-proof memo key for values computed from module state React cannot
 * see — i18n catalogs and content overlays, lazily loaded corpora, the Hijri
 * adjustment / observer in `lib/hijri.ts`.
 *
 * The React Compiler infers memo dependencies only from values referenced
 * inside the callback. A dep listed purely as an invalidation key
 * (`useMemo(() => getTopics(), [i18n.language])`) is dropped, so the memo
 * never recomputes. Route the read through the reader instead — the reader is
 * referenced, so it stays a dependency, and its identity changes with the key:
 *
 * ```ts
 * const read = useKeyedRead(hijriAdjustmentSignature(adjustment));
 * const grid = useMemo(() => read(() => buildHijriMonthGrid(y, m)), [read, y, m]);
 * ```
 *
 * Prefer the domain wrappers: `useContentRead()` (locale + overlays + corpus
 * versions) and `useHijriRead()`.
 */
export function useKeyedRead(...parts: ReadKeyPart[]): KeyedRead {
  // Wrappers forwarding a variable number of parts build the key with
  // `readKey()` and pass it as one part (the compiler can't compile spread
  // arguments to a hook call).
  const key = readKey(parts);
  return useMemo(() => createKeyedRead(key), [key]);
}
