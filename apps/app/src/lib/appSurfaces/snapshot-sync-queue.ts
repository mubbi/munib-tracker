/**
 * Latest-wins queue for widget / Watch / Wear / Live Activity snapshot syncs
 * (MOB-Q-10).
 *
 * A sync awaits dynamic content chunks before it builds, so two syncs can
 * overlap: a cold-start sync built from the still-empty tracker could resume
 * after a newer one and write its stale snapshot last. Here syncs run one at a
 * time, a queued sync is skipped once a newer one is requested, and a running
 * sync can ask `isCurrent()` after each await to stop before it writes over a
 * newer snapshot.
 */

export type SnapshotSyncTask = (isCurrent: () => boolean) => Promise<void>;

let tail: Promise<void> = Promise.resolve();
let latest = 0;

export function runLatestSnapshotSync(task: SnapshotSyncTask): Promise<void> {
  latest += 1;
  const generation = latest;
  const isCurrent = () => generation === latest;
  const run = tail.then(() => (isCurrent() ? task(isCurrent) : undefined));
  // A failed sync must not wedge the queue for the next one.
  tail = run.catch(() => undefined);
  return run;
}
