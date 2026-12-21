/**
 * Per-item removal markers for the union-merged synced lists (dua / durood /
 * 99-names favorites, Qur'an and hadith bookmarks).
 *
 * Those lists merge as a union so one device can't wipe another's additions —
 * which, on its own, makes every removal come back from the next device that
 * still holds the item. A removal therefore leaves a tombstone (`id → removed
 * at`) and every add has an add time; the merge keeps an item only when it was
 * added after its latest removal.
 *
 * Wire shape: the tombstones travel as a sibling `removed` field (and favorites'
 * add times as `added`) of the existing record value, which the server stores
 * as sent. A build that predates them parses the value as before and ignores
 * the fields: it keeps showing an item another device removed, and its next
 * push of the list (after a local edit) carries that item and no tombstones.
 * A current build still drops the item (its own tombstone wins) and pushes the
 * tombstone again, so only the old build's own list is affected.
 */

/** `id → ISO time`. */
export type ItemTimes = Record<string, string>;

/**
 * Tombstones older than this are dropped. A device that was offline for longer
 * and still holds the item without an add time brings it back once.
 */
export const TOMBSTONE_TTL_DAYS = 180;

const TTL_MS = TOMBSTONE_TTL_DAYS * 24 * 60 * 60 * 1000;

function instant(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

/** -1 / 0 / 1 for two ISO times: as instants (any precision), as strings when one doesn't parse. */
export function compareTimes(a: string, b: string): number {
  const ma = Date.parse(a);
  const mb = Date.parse(b);
  if (!Number.isNaN(ma) && !Number.isNaN(mb)) return Math.sign(ma - mb);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The later of two optional ISO times. */
export function laterTime(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return compareTimes(a, b) >= 0 ? a : b;
}

/** A pulled / stored `ItemTimes`, keeping only string → string entries. */
export function readItemTimes(value: unknown): ItemTimes {
  const out: ItemTimes = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, at] of Object.entries(value as Record<string, unknown>)) {
    if (typeof at === "string" && at.length > 0) out[id] = at;
  }
  return out;
}

/** Per-id later time of `a` and `b`. */
export function mergeItemTimes(a: ItemTimes, b: ItemTimes): ItemTimes {
  const out: ItemTimes = { ...a };
  for (const [id, at] of Object.entries(b)) {
    const merged = laterTime(out[id], at);
    if (merged !== undefined) out[id] = merged;
  }
  return out;
}

/** `removed` without the tombstones older than {@link TOMBSTONE_TTL_DAYS}. */
export function pruneTombstones(removed: ItemTimes, nowMs: number = Date.now()): ItemTimes {
  const cutoff = nowMs - TTL_MS;
  const out: ItemTimes = {};
  for (const [id, at] of Object.entries(removed)) {
    if (instant(at) >= cutoff) out[id] = at;
  }
  return out;
}

/**
 * True when an item added at `addedAt` (unknown = before any tombstone, e.g.
 * an item saved before tombstones existed) is gone because of a removal at
 * `removedAt`. A tie counts as removed.
 */
export function isRemovedAfterAdd(
  addedAt: string | undefined,
  removedAt: string | undefined,
): boolean {
  if (removedAt === undefined) return false;
  if (addedAt === undefined) return true;
  return compareTimes(removedAt, addedAt) >= 0;
}

/** `removed` with `id` marked removed at `at` (and the old markers pruned). */
export function withTombstone(removed: ItemTimes, id: string, at: string): ItemTimes {
  return pruneTombstones({ ...removed, [id]: at }, instant(at));
}

/** `times` without `id`. */
export function withoutItem(times: ItemTimes, id: string): ItemTimes {
  if (!(id in times)) return times;
  const { [id]: _dropped, ...rest } = times;
  return rest;
}

/** True when `times` holds no entry. */
export function isEmptyTimes(times: ItemTimes | undefined): boolean {
  return !times || Object.keys(times).length === 0;
}
