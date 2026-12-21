import {
  type ItemTimes,
  isRemovedAfterAdd,
  laterTime,
  mergeItemTimes,
  pruneTombstones,
  withoutItem,
} from "../item-tombstones";

/** A synced bookmark: one per key, the later `createdAt` wins a key both sides hold. */
export interface MergeableBookmark {
  id: string;
  createdAt: string;
  /**
   * When the bookmark was last put back (undo of a removal keeps the old
   * `createdAt`, so the list order stays put). Its add time for tombstones is
   * the later of the two.
   */
  addedAt?: string;
}

/** True when `a` should replace `b` for the same key (later `createdAt`, then larger id). */
function wins(a: MergeableBookmark, b: MergeableBookmark): boolean {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt;
  return a.id > b.id;
}

/** When `bookmark` was (last) added. */
export function bookmarkAddedAt(bookmark: MergeableBookmark): string {
  return laterTime(bookmark.createdAt, bookmark.addedAt) ?? bookmark.createdAt;
}

/**
 * Per-item union of the local bookmarks and a pulled list, minus every key
 * removed (a tombstone on either side, `db/item-tombstones.ts`) after its
 * bookmark was added. `differsFromRemote` is true when the result is not what
 * the server holds: a key only this device has, a key where this device's
 * bookmark won, or a server bookmark this device's tombstone removed. The
 * caller then stamps the merged list "now" so the next push carries it; with
 * the remote's watermark it would never be pushed. The tie-break makes every
 * device pick the same bookmark, so two devices can't keep re-stamping each
 * other.
 */
export function mergeBookmarks<T extends MergeableBookmark>(
  local: Readonly<Record<string, T>>,
  incoming: readonly T[],
  keyOf: (bookmark: T) => string,
  tombstones: { local?: ItemTimes; remote?: ItemTimes } = {},
  nowMs: number = Date.now(),
): { merged: Record<string, T>; removed: ItemTimes; differsFromRemote: boolean } {
  const remote = new Map<string, T>();
  for (const bookmark of incoming) {
    const key = keyOf(bookmark);
    const known = remote.get(key);
    if (!known || wins(bookmark, known)) remote.set(key, bookmark);
  }
  const allRemoved = pruneTombstones(
    mergeItemTimes(tombstones.local ?? {}, tombstones.remote ?? {}),
    nowMs,
  );
  let removed = allRemoved;
  const merged: Record<string, T> = {};
  for (const key of new Set([...Object.keys(local), ...remote.keys()])) {
    const mine = local[key];
    const theirs = remote.get(key);
    const winner = mine && theirs ? (wins(theirs, mine) ? theirs : mine) : (mine ?? theirs);
    if (!winner) continue;
    const addedAt = laterTime(
      mine ? bookmarkAddedAt(mine) : undefined,
      theirs ? bookmarkAddedAt(theirs) : undefined,
    );
    if (isRemovedAfterAdd(addedAt, allRemoved[key])) continue;
    merged[key] = addedAt && addedAt !== bookmarkAddedAt(winner) ? { ...winner, addedAt } : winner;
    removed = withoutItem(removed, key);
  }
  const differsFromRemote =
    Object.entries(merged).some(([key, bookmark]) => remote.get(key)?.id !== bookmark.id) ||
    [...remote.keys()].some((key) => !(key in merged));
  return { merged, removed, differsFromRemote };
}
