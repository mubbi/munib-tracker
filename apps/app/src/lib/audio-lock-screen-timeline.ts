/** Where the current track sits in its queue, as the lock screen shows it. */
export type LockScreenQueueContext = {
  queueIndex: number;
  queueLength: number;
  /**
   * Queue seconds that precede the current track (its start boundary), so the
   * lock screen can show elapsed time across the whole queue.
   */
  queuePosition?: number;
  /** Total seconds across the whole queue. */
  queueDuration?: number;
};

/**
 * Queue-wide timeline for the lock screen — `{ start, total }` in seconds — or
 * `undefined` when the lock screen should show the current file's own time
 * (a single track, or durations not known yet).
 */
export function lockScreenQueueTimeline(
  queue: LockScreenQueueContext | undefined,
): { start: number; total: number } | undefined {
  if (queue == null || queue.queueLength <= 1) return undefined;
  const total = queue.queueDuration ?? 0;
  if (!Number.isFinite(total) || total <= 0) return undefined;
  const rawStart = queue.queuePosition ?? 0;
  const start = Number.isFinite(rawStart) ? Math.max(0, rawStart) : 0;
  return { start, total: Math.max(total, start) };
}
