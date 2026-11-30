/** Outcome of {@link attempt} / {@link attemptSync}: the value, or what was thrown. */
export type Attempt<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * Runs `work` and returns a throw / rejection as a value.
 *
 * Use it in components and hooks instead of `try` blocks. The React Compiler
 * can't compile a function that contains a `try … finally`, a `try` without
 * `catch`, or a conditional / `?.` / `??` / `&&` inside a `try … catch`. The
 * whole component then runs uncompiled — nested callbacks count too.
 *
 * ```ts
 * setBusy(true);
 * const result = await attempt(() => save(draft));
 * setBusy(false);                        // the old `finally`
 * if (!result.ok) return showError(result.error);
 * ```
 */
export async function attempt<T>(work: () => Promise<T> | T): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Synchronous {@link attempt}. */
export function attemptSync<T>(work: () => T): Attempt<T> {
  try {
    return { ok: true, value: work() };
  } catch (error) {
    return { ok: false, error };
  }
}
