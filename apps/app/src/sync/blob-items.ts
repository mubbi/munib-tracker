/**
 * Per-item merge for the blob entities whose value is a collection of
 * independent user edits: a map (`fasting`: day → status), a set stored as an
 * array (Learn progress: completed topic ids) or one level of either inside an
 * object (`quran_guide_progress`, the daily intention flags).
 *
 * Why: a blob syncs as one record, and these used to be union-merged
 * (`{ ...remote, ...local }`). A union cannot express a removal, so an
 * un-marked fasting day or an un-ticked checklist row came back from the other
 * device and then bounced between them (MOB-Q-3).
 *
 * How, without changing what is stored or pushed as the value:
 * - The stores keep writing the same plain value, and the pushed record keeps
 *   `data.value` in the same shape. App builds from before this read it as they
 *   always did.
 * - Each device keeps, next to its sync fingerprints, when it last saw every
 *   item change ({@link ItemState}: a timestamp per present item, a tombstone
 *   per removed one). It is derived by diffing the stored value against the
 *   last known one each time the entity is pushed or merged, so no store has to
 *   record anything.
 * - The record carries those timestamps beside the value (`data.itemMeta`,
 *   {@link ItemMeta}). Old builds ignore the extra field.
 * - A merge decides item by item: the newer of "present with this value" and
 *   "removed" wins.
 *
 * A record from an old build has no `itemMeta`. Its items are then additions
 * at best: new ones are taken, a value conflict keeps the local one (as the
 * union did), and an item this device has a tombstone for stays removed,
 * because an old build re-sends every item it ever had and cannot say that one
 * was added again.
 *
 * Timestamps are this device's clock at the moment the change is noticed (its
 * next push or merge), not at the tap.
 */

const SEPARATOR = "\u001f";

/** Tombstones older than this are dropped (a device offline for longer can resurrect the item). */
export const ITEM_TOMBSTONE_TTL_MS = 400 * 24 * 60 * 60 * 1000;

/** 1: the value itself is the map / set. 2: an object whose members are maps / sets. */
export type ItemDepth = 1 | 2;

type ContainerKind = "set" | "map";

/** What a value looks like, so merged items can be put back in the same form. */
interface ItemShape {
  top: ContainerKind;
  /** Depth 2: the kind of each member that holds items of its own. */
  members: Record<string, ContainerKind>;
}

interface FlatItems {
  shape: ItemShape;
  /** Item key → value, in the value's own order. */
  items: Map<string, unknown>;
}

/** When this device last saw each item change. */
export interface ItemState {
  /** Present items: a fingerprint of the value and when it was set. */
  items: Record<string, { f: string; at: string }>;
  /** Removed items: when. */
  del: Record<string, string>;
}

/** The part of {@link ItemState} that travels in the sync record (`data.itemMeta`). */
export interface ItemMeta {
  v: 1;
  at: Record<string, string>;
  del: Record<string, string>;
}

/** Deterministic serialization: object keys are sorted so key order can't change the result. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/** FNV-1a (32-bit) of the canonical string, plus its length — ample for change detection. */
export function fingerprint(value: unknown): string {
  const str = stableStringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}:${str.length}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPrimitiveList(value: unknown): value is (string | number)[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" || typeof item === "number")
  );
}

/** The items of `value`, or `null` when it is not a map / set of the expected depth. */
function flatten(value: unknown, depth: ItemDepth): FlatItems | null {
  const items = new Map<string, unknown>();
  if (isPrimitiveList(value)) {
    for (const item of value) items.set(String(item), item);
    return { shape: { top: "set", members: {} }, items };
  }
  if (!isPlainObject(value)) return null;
  const members: Record<string, ContainerKind> = {};
  for (const [key, member] of Object.entries(value)) {
    if (key.includes(SEPARATOR)) return null;
    if (depth === 2 && isPrimitiveList(member)) {
      members[key] = "set";
      for (const item of member) items.set(`${key}${SEPARATOR}${String(item)}`, item);
    } else if (depth === 2 && isPlainObject(member)) {
      members[key] = "map";
      for (const [inner, innerValue] of Object.entries(member)) {
        items.set(`${key}${SEPARATOR}${inner}`, innerValue);
      }
    } else {
      items.set(key, member);
    }
  }
  return { shape: { top: "map", members }, items };
}

function unflatten(items: Map<string, unknown>, shape: ItemShape): unknown {
  if (shape.top === "set") return [...items.values()];
  const out: Record<string, unknown> = {};
  // Members exist even when empty: stores read `value.completedTopicIds.filter(…)`.
  for (const [key, kind] of Object.entries(shape.members)) out[key] = kind === "set" ? [] : {};
  for (const [key, value] of items) {
    const at = key.indexOf(SEPARATOR);
    const member = at < 0 ? undefined : key.slice(0, at);
    if (member === undefined || !(member in shape.members)) {
      out[key] = value;
    } else if (shape.members[member] === "set") {
      (out[member] as unknown[]).push(value);
    } else {
      (out[member] as Record<string, unknown>)[key.slice(at + 1)] = value;
    }
  }
  return out;
}

function isEmptyValue(value: unknown): boolean {
  if (value == null) return true;
  if (Array.isArray(value)) return value.length === 0;
  return isPlainObject(value) && Object.keys(value).length === 0;
}

/**
 * `local` and `remote` as items in one common shape, or `null` when either is
 * not item-shaped or the two disagree (a set on one side, a map on the other).
 * A missing / empty side takes the other's shape.
 */
function flattenPair(
  local: unknown,
  remote: unknown,
  depth: ItemDepth,
): { local: FlatItems; remote: FlatItems } | null {
  const a = isEmptyValue(local) ? null : flatten(local, depth);
  const b = isEmptyValue(remote) ? null : flatten(remote, depth);
  if ((!a && !isEmptyValue(local)) || (!b && !isEmptyValue(remote))) return null;
  const top: ContainerKind =
    a?.shape.top ?? b?.shape.top ?? (Array.isArray(local ?? remote) ? "set" : "map");
  if (a && b && a.shape.top !== b.shape.top) return null;
  const members = { ...(b?.shape.members ?? {}), ...(a?.shape.members ?? {}) };
  for (const key of Object.keys(members)) {
    if (a && b && key in a.shape.members && key in b.shape.members) {
      if (a.shape.members[key] !== b.shape.members[key]) return null;
    }
  }
  const common: ItemShape = { top, members };
  return {
    local: { shape: common, items: a?.items ?? new Map() },
    remote: { shape: common, items: b?.items ?? new Map() },
  };
}

/** `data.itemMeta` of a pulled record, or `null` (a build from before per-item merge). */
export function parseItemMeta(data: Record<string, unknown>): ItemMeta | null {
  const meta = data.itemMeta;
  if (!isPlainObject(meta) || meta.v !== 1) return null;
  const isStamps = (value: unknown): value is Record<string, string> =>
    isPlainObject(value) && Object.values(value).every((stamp) => typeof stamp === "string");
  return isStamps(meta.at) && isStamps(meta.del) ? { v: 1, at: meta.at, del: meta.del } : null;
}

export function toItemMeta(state: ItemState): ItemMeta {
  const at: Record<string, string> = {};
  for (const [key, item] of Object.entries(state.items)) at[key] = item.at;
  return { v: 1, at, del: { ...state.del } };
}

/**
 * Brings `state` up to date with the stored `value`: an item that is new or has
 * another value is stamped `nowIso`, an item that is gone becomes a tombstone.
 * Without a previous state (first run after the update) every item is stamped
 * `initialAt`: the time this device last established the blob, not "now", so a
 * removal another device made since then is not outvoted.
 *
 * Returns `null` when `value` is not item-shaped (nothing to track).
 */
export function refreshItemState(
  state: ItemState | undefined,
  value: unknown,
  depth: ItemDepth,
  nowIso: string,
  initialAt: string,
): ItemState | null {
  const flat = isEmptyValue(value) ? { items: new Map<string, unknown>() } : flatten(value, depth);
  if (!flat) return null;
  const next: ItemState = { items: {}, del: { ...(state?.del ?? {}) } };
  for (const [key, itemValue] of flat.items) {
    const f = fingerprint(itemValue);
    const known = state?.items[key];
    next.items[key] = known && known.f === f ? known : { f, at: state ? nowIso : initialAt };
    delete next.del[key];
  }
  for (const key of Object.keys(state?.items ?? {})) {
    if (!flat.items.has(key)) next.del[key] = nowIso;
  }
  const cutoff = new Date(Date.parse(nowIso) - ITEM_TOMBSTONE_TTL_MS).toISOString();
  for (const [key, at] of Object.entries(next.del)) {
    if (at < cutoff) delete next.del[key];
  }
  return next;
}

/**
 * Merges a pulled value into the local one, item by item. `state` must already
 * reflect `local` ({@link refreshItemState}). Returns `null` when the values
 * are not item-shaped or disagree in shape; the caller then falls back to the
 * old union rule.
 */
export function mergeItems(input: {
  local: unknown;
  state: ItemState;
  remote: unknown;
  remoteMeta: ItemMeta | null;
  remoteUpdatedAt: string;
  depth: ItemDepth;
  nowIso: string;
}): { value: unknown; state: ItemState } | null {
  const { state, remoteMeta, remoteUpdatedAt } = input;
  const pair = flattenPair(input.local, input.remote, input.depth);
  if (!pair) return null;

  const items = new Map(pair.local.items);
  const next: ItemState = { items: { ...state.items }, del: { ...state.del } };
  const take = (key: string, value: unknown, at: string) => {
    items.set(key, value);
    next.items[key] = { f: fingerprint(value), at };
    delete next.del[key];
  };

  for (const [key, remoteValue] of pair.remote.items) {
    // No metadata: an old build. Its items carry no time of their own.
    const remoteAt = remoteMeta ? (remoteMeta.at[key] ?? remoteUpdatedAt) : null;
    const local = next.items[key];
    const removedAt = next.del[key];
    if (local) {
      if (remoteAt === null) continue;
      const localValue = items.get(key);
      const same = local.f === fingerprint(remoteValue);
      if (same) {
        if (remoteAt > local.at) next.items[key] = { f: local.f, at: remoteAt };
      } else if (
        remoteAt > local.at ||
        // The same instant on both devices: both must pick the same value.
        (remoteAt === local.at && stableStringify(remoteValue) > stableStringify(localValue))
      ) {
        take(key, remoteValue, remoteAt);
      }
    } else if (removedAt !== undefined) {
      // Removed here. Only a later, dated "present" brings it back.
      if (remoteAt !== null && remoteAt >= removedAt) take(key, remoteValue, remoteAt);
    } else {
      take(key, remoteValue, remoteAt ?? remoteUpdatedAt);
    }
  }

  // Expired tombstones are not taken over (this device drops its own at the same age).
  const cutoff = new Date(Date.parse(input.nowIso) - ITEM_TOMBSTONE_TTL_MS).toISOString();
  for (const [key, removedAt] of Object.entries(remoteMeta?.del ?? {})) {
    if (pair.remote.items.has(key) || removedAt < cutoff) continue;
    const local = next.items[key];
    if (local) {
      if (removedAt <= local.at) continue;
      items.delete(key);
      delete next.items[key];
      next.del[key] = removedAt;
    } else if (!(next.del[key] !== undefined && next.del[key] >= removedAt)) {
      // Remember it, so this device's next push tells the others too.
      next.del[key] = removedAt;
    }
  }

  return { value: unflatten(items, pair.local.shape), state: next };
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || stableStringify(a ?? null) === stableStringify(b ?? null);
}

/**
 * Three-way merge used when a writer that still holds the value from before a
 * sync merge (`base`) saves its copy (`mine`) over the merged value on disk
 * (`theirs`): what the writer changed since `base` is applied to `theirs`,
 * everything else is kept from `theirs`.
 *
 * Maps are merged per key and sets per member, one level into nested maps /
 * sets. Any other value has no parts to merge: the writer's copy wins if it
 * changed it, as before.
 */
export function rebaseValue(base: unknown, mine: unknown, theirs: unknown, depth = 2): unknown {
  if (sameValue(base, mine)) return theirs;
  if (sameValue(base, theirs)) return mine;
  const lists = [base, mine, theirs].filter((value) => value != null);
  if (depth > 0 && lists.every(isPrimitiveList)) {
    const was = new Set((base as unknown[] | null | undefined) ?? []);
    const now = new Set((mine as unknown[] | null | undefined) ?? []);
    const out = ((theirs as unknown[] | null | undefined) ?? []).filter(
      (item) => !(was.has(item) && !now.has(item)),
    );
    for (const item of now) if (!was.has(item) && !out.includes(item)) out.push(item);
    return out;
  }
  if (depth > 0 && lists.every(isPlainObject)) {
    const was = (base ?? {}) as Record<string, unknown>;
    const now = (mine ?? {}) as Record<string, unknown>;
    const disk = (theirs ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(disk), ...Object.keys(now)])) {
      if (sameValue(was[key], now[key]) && key in was === key in now) {
        if (key in disk) out[key] = disk[key];
      } else if (key in now) {
        out[key] = key in disk ? rebaseValue(was[key], now[key], disk[key], depth - 1) : now[key];
      }
    }
    return out;
  }
  return mine;
}
