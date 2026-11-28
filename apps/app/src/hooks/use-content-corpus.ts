import { useCallback, useEffect, useState } from "react";

import type { ContentCorpus } from "@/lib/content-loaders";

/** Shared empty list while loading (never mutated). */
const EMPTY: never[] = [];

export type ContentCorpusState<T> = {
  /** The corpus, or `[]` until it has loaded. */
  items: T[];
  /**
   * True once the load settled — wait for this before treating a missing id as
   * not found. A failed load settles with `[]` (never loading forever); check
   * `failed` before showing an empty / not-found state.
   */
  ready: boolean;
  /** The load failed (e.g. an offline web chunk) — show `RetryCard` with `error`, not an empty state. */
  failed: boolean;
  /** The load failure, when `failed`. */
  error: unknown;
  /** Loads the corpus again after a failure. */
  retry: () => void;
};

/**
 * Loads a content corpus (duas, adhkar, duroods, 99 names) for a screen. A warm
 * corpus is returned on the first render (no empty flash on revisits); a cold
 * one loads its own chunk once.
 *
 * Like `useEnsureContent`, the state update is not cancelled on cleanup: Strict
 * Mode and quick navigations can clean up the first effect while the dynamic
 * import still resolves, and skipping the update would leave the screen empty.
 */
export function useContentCorpus<T>(corpus: ContentCorpus<T>): ContentCorpusState<T> {
  const [items, setItems] = useState<T[] | undefined>(corpus.peek);
  // Boxed so a falsy rejection reason still counts as a failure.
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load from `retry`
  useEffect(() => {
    const warm = corpus.peek();
    if (warm) {
      setItems(warm);
      setFailure(null);
      return;
    }
    void corpus.load().then(
      (loaded) => {
        setItems(loaded);
        setFailure(null);
      },
      (error: unknown) => {
        setItems(EMPTY);
        setFailure({ error });
      },
    );
  }, [corpus, attempt]);

  const retry = useCallback(() => {
    setFailure(null);
    setItems(undefined);
    setAttempt((n) => n + 1);
  }, []);

  return {
    items: items ?? EMPTY,
    ready: items !== undefined,
    failed: failure != null,
    error: failure?.error,
    retry,
  };
}
