import { ZIKR_CATEGORY_SET } from "@munib-tracker/shared/constants";
import type { AfterSalahPrayer, ZikrCategoryId, ZikrItem } from "@munib-tracker/shared/types";

/**
 * Personal adhkar lists (pure — no stores, no hooks).
 *
 * Built-in lists (morning, evening, after salah, …) keep their sourced text; a
 * user may only hide items, reorder them, change their repetition targets and
 * add extra items (their own adhkar or a built-in zikr from another list).
 * Custom lists hold any mix of built-in and personal adhkar, each with its own
 * target. Both are resolved here into plain `ZikrItem[]`, so every consumer —
 * list screens, guided sessions, progress, due-now cards and widgets — reads
 * the same items through `zikrByCategory()` / `customZikrListItems()`.
 *
 * Item ids: a built-in zikr in its own list keeps its corpus id (so existing
 * counts and favorites carry on). Anything else is *scoped* to its list —
 * `<scope>~zikr:<id>` or `<scope>~custom:<id>` — so the same zikr in two lists
 * keeps two separate daily counts.
 */

/** A list entry: a built-in zikr (`zikr:<id>`) or a personal one (`custom:<id>`). */
export type ZikrListRef = `zikr:${string}` | `custom:${string}`;

/**
 * After-salah fields of an item added to the after-salah list: which salah it
 * follows (absent / empty: every fard salah), per-salah targets and whether a
 * weak narration makes it optional. A personal copy of a salah-specific zikr
 * keeps the original's; a personal zikr gets the salah the user picked.
 */
export type AfterSalahFields = Pick<
  ZikrItem,
  "prayers" | "prayerTargets" | "optional" | "optionalPrayers"
>;

export interface ZikrListCustomization {
  categoryId: ZikrCategoryId;
  /** Built-in item ids the user hid from this list. */
  hidden: string[];
  /**
   * Item ids (native or scoped) in the user's order. An id missing from it (a
   * zikr added to the dataset later) keeps its place after its default neighbour.
   */
  order?: string[];
  /** Repetition target overrides by item id. */
  targets: Record<string, number>;
  /** Items added to this built-in list. */
  extras: ZikrListRef[];
  /** After-salah list only: the salah fields of added items, by item id. */
  afterSalah?: Record<string, AfterSalahFields>;
  updatedAt: string;
}

export interface CustomZikrListItem {
  ref: ZikrListRef;
  /** Daily repetitions (at least one). */
  target: number;
}

export interface CustomZikrList {
  id: string;
  title: string;
  items: CustomZikrListItem[];
  /**
   * Daily reminder time (`HH:mm`, the location's wall clock). It also opens the
   * list's window on the adhkar widget (until the next Fajr); absent: neither.
   */
  reminderTime?: string;
  createdAt: string;
  updatedAt: string;
}

/** `HH:mm`, 00:00–23:59. */
export function isReminderTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** One adhkar set's result for a day, frozen once that day is over. */
export interface AdhkarSetResult {
  completed: number;
  total: number;
  /** At least one zikr of the set was recited. */
  started: boolean;
}

/** Every set's result for one adhkar day, by `adhkarSetKey`. */
export type AdhkarDayResult = Record<string, AdhkarSetResult>;

/** The personal-adhkar fields a list needs (a subset of `CustomAdhkar`). */
export interface ZikrListAdhkar {
  id: string;
  title: string;
  arabic: string;
  transliteration?: string;
  translation?: string;
  reference?: string;
  targetCount?: number;
}

export interface ZikrListsSnapshot {
  customizations: Partial<Record<ZikrCategoryId, ZikrListCustomization>>;
  lists: CustomZikrList[];
  adhkar: ZikrListAdhkar[];
}

const EMPTY_SNAPSHOT: ZikrListsSnapshot = { customizations: {}, lists: [], adhkar: [] };

let snapshot: ZikrListsSnapshot = EMPTY_SNAPSHOT;
let snapshotVersion = 0;
let adhkarById = new Map<string, ZikrListAdhkar>();

/** Installs the user's lists (called by the zikr-lists store on every change). */
export function setZikrListsSnapshot(next: ZikrListsSnapshot): void {
  snapshot = next;
  adhkarById = new Map(next.adhkar.map((item) => [item.id, item]));
  snapshotVersion += 1;
}

/** Bumped on every snapshot change — the memo key for screens (`useZikrListsRead`). */
export function getZikrListsVersion(): number {
  return snapshotVersion;
}

export function getZikrListsSnapshot(): ZikrListsSnapshot {
  return snapshot;
}

/** Jest-only: back to no customizations. */
export function __resetZikrListsForTests(): void {
  setZikrListsSnapshot(EMPTY_SNAPSHOT);
}

// ── Ids ──────────────────────────────────────────────────────────────────────

const SCOPE_SEPARATOR = "~";

export function zikrRef(zikrId: string): ZikrListRef {
  return `zikr:${zikrId}`;
}

export function customRef(adhkarId: string): ZikrListRef {
  return `custom:${adhkarId}`;
}

export function parseZikrListRef(ref: string): { kind: "zikr" | "custom"; id: string } | undefined {
  const colon = ref.indexOf(":");
  if (colon <= 0) return undefined;
  const kind = ref.slice(0, colon);
  const id = ref.slice(colon + 1);
  if (!id || (kind !== "zikr" && kind !== "custom")) return undefined;
  return { kind, id };
}

export function isZikrListRef(value: unknown): value is ZikrListRef {
  return typeof value === "string" && parseZikrListRef(value) !== undefined;
}

/** The id an item gets inside a list it does not natively belong to. */
export function scopedZikrId(scope: string, ref: ZikrListRef): string {
  return `${scope}${SCOPE_SEPARATOR}${ref}`;
}

export function parseScopedZikrId(
  id: string,
): { scope: string; ref: ZikrListRef; kind: "zikr" | "custom"; refId: string } | undefined {
  const at = id.indexOf(SCOPE_SEPARATOR);
  if (at <= 0) return undefined;
  const scope = id.slice(0, at);
  const ref = id.slice(at + 1);
  const parsed = parseZikrListRef(ref);
  if (!parsed) return undefined;
  return { scope, ref: ref as ZikrListRef, kind: parsed.kind, refId: parsed.id };
}

/**
 * The corpus id behind a list item — for content keyed by zikr id (Qur'an
 * passages, source hadith, audio). Personal adhkar have none.
 */
export function contentZikrId(id: string): string {
  const scoped = parseScopedZikrId(id);
  if (!scoped) return id;
  return scoped.kind === "zikr" ? scoped.refId : id;
}

/** True for a scope that names a custom list (not a built-in category). */
export function isCustomListScope(scope: string): boolean {
  return !ZIKR_CATEGORY_SET.has(scope);
}

export function clampTarget(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_ZIKR_TARGET, Math.max(1, Math.floor(value)));
}

/** Upper bound for a repetition target (keeps a typo from making a list endless). */
export const MAX_ZIKR_TARGET = 10_000;

// ── Resolution ──────────────────────────────────────────────────────────────

/** Fields that only mean something inside the built-in after-salah list. */
function withoutSetFields(item: ZikrItem): ZikrItem {
  const {
    prayers: _prayers,
    prayerTargets: _prayerTargets,
    prayerVirtues: _prayerVirtues,
    optionalPrayers: _optionalPrayers,
    optional: _optional,
    ...rest
  } = item;
  return rest;
}

/** Only the after-salah fields that carry something (no empty arrays / maps). */
export function salahFields(fields: AfterSalahFields): AfterSalahFields {
  const out: AfterSalahFields = {};
  if (fields.prayers?.length) out.prayers = [...fields.prayers];
  if (fields.prayerTargets && Object.keys(fields.prayerTargets).length) {
    out.prayerTargets = { ...fields.prayerTargets };
  }
  if (fields.optional) out.optional = true;
  if (fields.optionalPrayers?.length) out.optionalPrayers = [...fields.optionalPrayers];
  return out;
}

/** A personal zikr as a `ZikrItem` (no sourced translations — its own text only). */
export function adhkarAsZikrItem(
  adhkar: ZikrListAdhkar,
  id: string,
  categoryId: ZikrCategoryId,
): ZikrItem {
  return {
    id,
    categoryId,
    title: adhkar.title,
    arabic: adhkar.arabic,
    transliteration: adhkar.transliteration ?? "",
    translation: adhkar.translation ?? "",
    ...(adhkar.reference ? { reference: adhkar.reference } : {}),
    ...(adhkar.targetCount ? { targetCount: clampTarget(adhkar.targetCount) } : {}),
  };
}

/** An item with the user's target in place of the sourced one(s). */
function withTarget(item: ZikrItem, target: number | undefined): ZikrItem {
  if (target == null) return item;
  const { prayerTargets: _prayerTargets, ...rest } = item;
  return { ...rest, targetCount: clampTarget(target) };
}

export type BuiltinLookup = (zikrId: string) => ZikrItem | undefined;

/** Resolve a ref placed in `scope` (category or custom list) into an item, if it still exists. */
export function resolveRefItem(
  scope: string,
  ref: ZikrListRef,
  categoryId: ZikrCategoryId,
  lookup: BuiltinLookup,
): ZikrItem | undefined {
  const parsed = parseZikrListRef(ref);
  if (!parsed) return undefined;
  const id = scopedZikrId(scope, ref);
  if (parsed.kind === "custom") {
    const adhkar = adhkarById.get(parsed.id);
    return adhkar ? adhkarAsZikrItem(adhkar, id, categoryId) : undefined;
  }
  const builtin = lookup(parsed.id);
  return builtin ? { ...withoutSetFields(builtin), id, categoryId } : undefined;
}

export type ResolvedListEntry = {
  item: ZikrItem;
  /** Built-in item of this list (vs. an extra the user added). */
  native: boolean;
  hidden: boolean;
  /** The target before the user's override. */
  defaultTarget: number;
};

/**
 * The user's order, with every entry it doesn't name (e.g. a zikr the dataset
 * gained after the user reordered) slotted right after the entry it follows by
 * default — or first, when it opens the list.
 */
export function sortByOrder<T>(entries: T[], idOf: (entry: T) => string, order?: string[]): T[] {
  if (!order?.length) return entries;
  const rank = new Map(order.map((id, index) => [id, index]));
  const ranked = entries
    .filter((entry) => rank.has(idOf(entry)))
    .sort((a, b) => (rank.get(idOf(a)) ?? 0) - (rank.get(idOf(b)) ?? 0));
  const out = [...ranked];
  let previous: T | undefined;
  for (const entry of entries) {
    if (!rank.has(idOf(entry))) {
      const at = previous === undefined ? 0 : out.indexOf(previous) + 1;
      out.splice(at, 0, entry);
    }
    previous = entry;
  }
  return out;
}

function baseTarget(item: ZikrItem): number {
  return item.targetCount && item.targetCount > 0 ? Math.floor(item.targetCount) : 1;
}

/**
 * Every entry of a built-in list — hidden ones included (for the editor) — in
 * the user's order with their targets applied.
 */
export function resolveCategoryEntries(
  categoryId: ZikrCategoryId,
  builtins: ZikrItem[],
  lookup: BuiltinLookup,
  customization: ZikrListCustomization | undefined = snapshot.customizations[categoryId],
): ResolvedListEntry[] {
  if (!customization) {
    return builtins.map((item) => ({
      item,
      native: true,
      hidden: false,
      defaultTarget: baseTarget(item),
    }));
  }
  const hidden = new Set(customization.hidden);
  const natives = builtins.map((item) => ({
    item: withTarget(item, customization.targets[item.id]),
    native: true,
    hidden: hidden.has(item.id),
    defaultTarget: baseTarget(item),
  }));
  const extras: ResolvedListEntry[] = [];
  const seen = new Set<string>();
  for (const ref of customization.extras) {
    const found = resolveRefItem(categoryId, ref, categoryId, lookup);
    if (!found || seen.has(found.id)) continue;
    seen.add(found.id);
    const salah = categoryId === "after_prayer" ? customization.afterSalah?.[found.id] : undefined;
    const resolved = salah ? { ...found, ...salahFields(salah) } : found;
    extras.push({
      item: withTarget(resolved, customization.targets[resolved.id]),
      native: false,
      hidden: false,
      defaultTarget: baseTarget(resolved),
    });
  }
  return sortByOrder([...natives, ...extras], (entry) => entry.item.id, customization.order);
}

/**
 * A built-in zikr read on its own (by corpus id) with the user's target for it
 * in its own list — what `zikrByCategory(item.categoryId)` would give for it,
 * without resolving the whole list. Hidden or untouched: as sourced.
 */
export function withOwnListTarget(item: ZikrItem): ZikrItem {
  const customization = snapshot.customizations[item.categoryId];
  const target = customization?.targets[item.id];
  if (target == null || customization?.hidden.includes(item.id)) return item;
  return withTarget(item, target);
}

/** The visible items of a built-in list, as the user arranged it. */
export function applyCategoryCustomization(
  categoryId: ZikrCategoryId,
  builtins: ZikrItem[],
  lookup: BuiltinLookup,
): ZikrItem[] {
  const customization = snapshot.customizations[categoryId];
  if (!customization) return builtins;
  return resolveCategoryEntries(categoryId, builtins, lookup, customization)
    .filter((entry) => !entry.hidden)
    .map((entry) => entry.item);
}

/**
 * Whether a ref still points at something: a personal zikr that was deleted (or
 * hasn't synced to this device yet) is kept in its lists but not shown, counted
 * or moved over.
 */
export function isRefLive(ref: ZikrListRef): boolean {
  const parsed = parseZikrListRef(ref);
  if (!parsed) return false;
  return parsed.kind === "zikr" || adhkarById.has(parsed.id);
}

/** How many entries of a custom list show (dangling personal refs left out). */
export function liveListItemCount(list: CustomZikrList): number {
  return list.items.filter((item) => isRefLive(item.ref)).length;
}

export function getCustomZikrList(listId: string): CustomZikrList | undefined {
  return snapshot.lists.find((list) => list.id === listId);
}

/** A custom list's items (refs that no longer resolve are dropped). Counted per day. */
export function resolveCustomListItems(listId: string, lookup: BuiltinLookup): ZikrItem[] {
  const list = getCustomZikrList(listId);
  if (!list) return [];
  const out: ZikrItem[] = [];
  const seen = new Set<string>();
  for (const entry of list.items) {
    const resolved = resolveRefItem(list.id, entry.ref, "anytime", lookup);
    if (!resolved || seen.has(resolved.id)) continue;
    seen.add(resolved.id);
    out.push({ ...resolved, targetCount: clampTarget(entry.target) });
  }
  return out;
}

/** Whether the user changed a built-in list at all (for "Reset to default"). */
export function isCategoryCustomized(customization: ZikrListCustomization | undefined): boolean {
  if (!customization) return false;
  return (
    customization.hidden.length > 0 ||
    customization.extras.some(isRefLive) ||
    Object.keys(customization.targets).length > 0 ||
    (customization.order?.length ?? 0) > 0
  );
}

/** Moves `id` one step up (-1) or down (+1) within the full visible-order id list. */
export function moveInOrder(ids: string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return ids;
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

// ── Edits (pure: the store persists the result) ──────────────────────────────

export function toggleHiddenItem(
  customization: ZikrListCustomization,
  itemId: string,
): ZikrListCustomization {
  const hidden = customization.hidden.includes(itemId)
    ? customization.hidden.filter((id) => id !== itemId)
    : [...customization.hidden, itemId];
  return { ...customization, hidden };
}

/** Sets a target override; the item's own target clears it. */
export function setItemTarget(
  customization: ZikrListCustomization,
  itemId: string,
  target: number,
  defaultTarget: number,
): ZikrListCustomization {
  const { [itemId]: _previous, ...targets } = customization.targets;
  const next = clampTarget(target);
  return {
    ...customization,
    targets: next === defaultTarget ? targets : { ...targets, [itemId]: next },
  };
}

/** Writes the full id order after a move (ids = every entry, hidden included). */
export function reorderItems(
  customization: ZikrListCustomization,
  ids: string[],
  itemId: string,
  delta: -1 | 1,
): ZikrListCustomization {
  return { ...customization, order: moveInOrder(ids, itemId, delta) };
}

/** Adds refs not already in the list (a built-in of this list is never re-added). */
export function addCategoryExtras(
  customization: ZikrListCustomization,
  refs: ZikrListRef[],
  nativeIds: ReadonlySet<string>,
): ZikrListCustomization {
  const extras = [...customization.extras];
  for (const ref of refs) {
    const parsed = parseZikrListRef(ref);
    if (!parsed || extras.includes(ref)) continue;
    if (parsed.kind === "zikr" && nativeIds.has(parsed.id)) continue;
    extras.push(ref);
  }
  return { ...customization, extras };
}

/** Removes an added item (and its target / order entries). */
export function removeCategoryExtra(
  customization: ZikrListCustomization,
  itemId: string,
): ZikrListCustomization {
  const scoped = parseScopedZikrId(itemId);
  if (!scoped) return customization;
  const { [itemId]: _target, ...targets } = customization.targets;
  return {
    ...withSalahFields(customization, itemId, undefined),
    extras: customization.extras.filter((ref) => ref !== scoped.ref),
    targets,
    ...(customization.order ? { order: customization.order.filter((id) => id !== itemId) } : {}),
  };
}

/** Sets (or, with nothing to keep, clears) an added after-salah item's salah fields. */
export function withSalahFields(
  customization: ZikrListCustomization,
  itemId: string,
  fields: AfterSalahFields | undefined,
): ZikrListCustomization {
  const { [itemId]: _previous, ...rest } = customization.afterSalah ?? {};
  const kept = fields ? salahFields(fields) : {};
  const afterSalah = Object.keys(kept).length ? { ...rest, [itemId]: kept } : rest;
  const { afterSalah: _old, ...base } = customization;
  return Object.keys(afterSalah).length ? { ...base, afterSalah } : base;
}

export function addListItems(list: CustomZikrList, items: CustomZikrListItem[]): CustomZikrList {
  const present = new Set(list.items.map((item) => item.ref));
  const added = items.filter((item) => !present.has(item.ref) && present.add(item.ref));
  return {
    ...list,
    items: [...list.items, ...added.map((item) => ({ ...item, target: clampTarget(item.target) }))],
  };
}

export function removeListItem(list: CustomZikrList, ref: ZikrListRef): CustomZikrList {
  return { ...list, items: list.items.filter((item) => item.ref !== ref) };
}

/** Swaps an entry with its next shown neighbour (hidden dangling refs stay where they are). */
export function moveListItem(
  list: CustomZikrList,
  ref: ZikrListRef,
  delta: -1 | 1,
): CustomZikrList {
  const from = list.items.findIndex((item) => item.ref === ref);
  if (from < 0) return list;
  let to = from + delta;
  while (
    to >= 0 &&
    to < list.items.length &&
    !isRefLive((list.items[to] as CustomZikrListItem).ref)
  ) {
    to += delta;
  }
  if (to < 0 || to >= list.items.length) return list;
  const items = [...list.items];
  [items[from], items[to]] = [items[to] as CustomZikrListItem, items[from] as CustomZikrListItem];
  return { ...list, items };
}

export function setListItemTarget(
  list: CustomZikrList,
  ref: ZikrListRef,
  target: number,
): CustomZikrList {
  return {
    ...list,
    items: list.items.map((item) =>
      item.ref === ref ? { ...item, target: clampTarget(target) } : item,
    ),
  };
}

/** The ref behind a list item id (native built-in ids map to `zikr:<id>`). */
export function refForItemId(itemId: string): ZikrListRef {
  return parseScopedZikrId(itemId)?.ref ?? zikrRef(itemId);
}

// ── Undo: put a removed item back exactly where it was ──────────────────────

function insertAt<T>(values: readonly T[], index: number, value: T): T[] {
  const out = [...values];
  out.splice(Math.min(Math.max(index, 0), out.length), 0, value);
  return out;
}

/** Where an added item sat in a built-in list: its place, target and salah fields. */
export interface CategoryItemSlot {
  ref: ZikrListRef;
  extraIndex: number;
  /** Its place in the user's order (absent: the list had no order, or it wasn't in it). */
  orderIndex?: number;
  target?: number;
  afterSalah?: AfterSalahFields;
}

/** The slot of an added item (`undefined` for a native item or one not in the list). */
export function categoryItemSlot(
  customization: ZikrListCustomization,
  itemId: string,
): CategoryItemSlot | undefined {
  const scoped = parseScopedZikrId(itemId);
  if (!scoped) return undefined;
  const extraIndex = customization.extras.indexOf(scoped.ref);
  if (extraIndex < 0) return undefined;
  const orderIndex = customization.order?.indexOf(itemId) ?? -1;
  const target = customization.targets[itemId];
  const afterSalah = customization.afterSalah?.[itemId];
  return {
    ref: scoped.ref,
    extraIndex,
    ...(orderIndex >= 0 ? { orderIndex } : {}),
    ...(target != null ? { target } : {}),
    ...(afterSalah ? { afterSalah: salahFields(afterSalah) } : {}),
  };
}

/** Puts a removed added item back in its slot (edits made since then stay). */
export function restoreCategoryItem(
  customization: ZikrListCustomization,
  slot: CategoryItemSlot,
): ZikrListCustomization {
  if (customization.extras.includes(slot.ref)) return customization;
  const itemId = scopedZikrId(customization.categoryId, slot.ref);
  const order = customization.order;
  const restored: ZikrListCustomization = {
    ...customization,
    extras: insertAt(customization.extras, slot.extraIndex, slot.ref),
    targets:
      slot.target != null
        ? { ...customization.targets, [itemId]: slot.target }
        : customization.targets,
    ...(order?.length && slot.orderIndex != null
      ? {
          order: insertAt(
            order.filter((id) => id !== itemId),
            slot.orderIndex,
            itemId,
          ),
        }
      : {}),
  };
  return slot.afterSalah ? withSalahFields(restored, itemId, slot.afterSalah) : restored;
}

/** Where an entry sat in a custom list (its place and target). */
export interface ListItemSlot {
  index: number;
  item: CustomZikrListItem;
}

export function listItemSlot(list: CustomZikrList, ref: ZikrListRef): ListItemSlot | undefined {
  const index = list.items.findIndex((item) => item.ref === ref);
  const item = list.items[index];
  return item ? { index, item: { ...item } } : undefined;
}

/** Puts a removed entry back in its place (once; edits made since then stay). */
export function restoreListItem(list: CustomZikrList, slot: ListItemSlot): CustomZikrList {
  if (list.items.some((item) => item.ref === slot.item.ref)) return list;
  return { ...list, items: insertAt(list.items, slot.index, slot.item) };
}

// ── Placements: one personal zikr in many lists ─────────────────────────────

/** Where a personal zikr shows: built-in lists, custom lists, and (after salah) which salah. */
export interface AdhkarPlacement {
  categories: ZikrCategoryId[];
  lists: string[];
  /** After-salah only; empty = after every fard salah. */
  afterSalahPrayers: AfterSalahPrayer[];
}

export const EMPTY_PLACEMENT: AdhkarPlacement = {
  categories: [],
  lists: [],
  afterSalahPrayers: [],
};

/** Every list a personal zikr is in, from the current lists. */
export function adhkarPlacement(
  adhkarId: string,
  source: Pick<ZikrListsSnapshot, "customizations" | "lists"> = snapshot,
): AdhkarPlacement {
  const ref = customRef(adhkarId);
  const categories = (Object.values(source.customizations) as ZikrListCustomization[])
    .filter((customization) => customization.extras.includes(ref))
    .map((customization) => customization.categoryId);
  const afterSalah =
    source.customizations.after_prayer?.afterSalah?.[scopedZikrId("after_prayer", ref)];
  return {
    categories,
    lists: source.lists
      .filter((list) => list.items.some((item) => item.ref === ref))
      .map((l) => l.id),
    afterSalahPrayers: afterSalah?.prayers ? [...afterSalah.prayers] : [],
  };
}

/** A built-in list with a personal zikr put in (or taken out of) it. */
export function placeInCategory(
  customization: ZikrListCustomization,
  adhkarId: string,
  include: boolean,
  afterSalahPrayers: AfterSalahPrayer[] = [],
): ZikrListCustomization {
  const ref = customRef(adhkarId);
  const itemId = scopedZikrId(customization.categoryId, ref);
  if (!include) {
    return customization.extras.includes(ref)
      ? removeCategoryExtra(customization, itemId)
      : customization;
  }
  const withRef = customization.extras.includes(ref)
    ? customization
    : { ...customization, extras: [...customization.extras, ref] };
  if (customization.categoryId !== "after_prayer") return withRef;
  const current = customization.afterSalah?.[itemId] ?? {};
  return withSalahFields(withRef, itemId, { ...current, prayers: afterSalahPrayers });
}

/**
 * Every slot a personal zikr holds — taken before it is deleted, so Undo puts
 * it back in each list at its place, with its targets, order and salah fields.
 */
export interface AdhkarSlots {
  categories: Partial<Record<ZikrCategoryId, CategoryItemSlot>>;
  lists: Record<string, ListItemSlot>;
}

export function adhkarSlots(
  adhkarId: string,
  source: Pick<ZikrListsSnapshot, "customizations" | "lists"> = snapshot,
): AdhkarSlots {
  const ref = customRef(adhkarId);
  const categories: AdhkarSlots["categories"] = {};
  for (const customization of Object.values(source.customizations) as ZikrListCustomization[]) {
    const slot = categoryItemSlot(customization, scopedZikrId(customization.categoryId, ref));
    if (slot) categories[customization.categoryId] = slot;
  }
  const lists: AdhkarSlots["lists"] = {};
  for (const list of source.lists) {
    const slot = listItemSlot(list, ref);
    if (slot) lists[list.id] = slot;
  }
  return { categories, lists };
}

/** A custom list with a personal zikr put in (at `target`) or taken out. */
export function placeInList(
  list: CustomZikrList,
  adhkarId: string,
  include: boolean,
  target: number,
): CustomZikrList {
  const ref = customRef(adhkarId);
  const present = list.items.some((item) => item.ref === ref);
  if (include) return present ? list : addListItems(list, [{ ref, target }]);
  return present ? removeListItem(list, ref) : list;
}
