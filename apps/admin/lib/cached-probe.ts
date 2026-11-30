/**
 * Memoise an async probe per server instance for `ttlMs`, with single-flight:
 * concurrent callers inside the window share one in-flight run. Used so the
 * anonymous `/api/health/db?iAmAdmin=1` check can't be turned into a flood of
 * DB queries (and pooler connections) — it answers from the cache instead.
 */
export function createCachedProbe<T>(
  probe: () => Promise<T>,
  ttlMs: number,
  now: () => number = Date.now,
): () => Promise<T> {
  let cached: { at: number; value: T } | null = null;
  let inFlight: Promise<T> | null = null;
  return () => {
    if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.value);
    if (inFlight) return inFlight;
    const run = probe().then((value) => {
      cached = { at: now(), value };
      return value;
    });
    inFlight = run;
    // Clear the slot either way; a failed probe is retried by the next caller.
    run.then(
      () => {
        inFlight = null;
      },
      () => {
        inFlight = null;
      },
    );
    return run;
  };
}
