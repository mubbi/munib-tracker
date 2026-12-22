import { ZIKR_CATEGORY_IDS, ZIKR_CATEGORY_LABELS } from "@munib-tracker/shared/constants";
import type { ZikrCategoryId, ZikrItem } from "@munib-tracker/shared/types";
import type { SymbolViewProps } from "expo-symbols";
import { type ContentCorpus, loadZikrItems } from "@/lib/content-loaders";
import { deriveSeasonalZikr } from "@/lib/seasonal-zikr";
import {
  applyCategoryCustomization,
  type BuiltinLookup,
  isCustomListScope,
  parseScopedZikrId,
  type ResolvedListEntry,
  resolveCategoryEntries,
  resolveCustomListItems,
  resolveRefItem,
  withOwnListTarget,
  type ZikrListRef,
} from "@/lib/zikr-lists";
import { ZIKR_CATEGORY_ICONS } from "@/lib/zikr-ui";

export { ZIKR_CATEGORY_ICONS } from "@/lib/zikr-ui";

type SymbolName = SymbolViewProps["name"];

let zikrItemsCache: ZikrItem[] | undefined;

/** Jest-only: inject corpus without production modules `require()`-ing content. */
export function __setZikrItemsForTests(items: ZikrItem[]): void {
  zikrItemsCache = items;
}

async function ensureZikrItems(): Promise<ZikrItem[]> {
  if (zikrItemsCache) return zikrItemsCache;
  zikrItemsCache = await loadZikrItems();
  return zikrItemsCache;
}

function getZikrItemsSync(): ZikrItem[] {
  return zikrItemsCache ?? [];
}

/**
 * Start the corpus load from a sync getter. On web it is an async chunk, so an
 * offline fetch can reject — swallow it (the cache stays empty and the next
 * call retries) instead of leaving an unhandled rejection.
 */
function warmZikrItems(): void {
  if (!zikrItemsCache) ensureZikrItems().catch(() => {});
}

/** Warm the zikr corpus (tracker / zikr screens). */
export async function ensureZikrCorpus(): Promise<ZikrItem[]> {
  return ensureZikrItems();
}

/** The zikr corpus for `useContentCorpus` (shares this module's cache). */
export const ZIKR_CORPUS: ContentCorpus<ZikrItem> = {
  load: ensureZikrItems,
  peek: () => zikrItemsCache,
};

/** The sourced items of a built-in list, before the user's hide / order / target changes. */
export function builtinZikrByCategory(categoryId: ZikrCategoryId): ZikrItem[] {
  // Kick off async load when empty (web/native after navigation); Jest warms via setup.
  warmZikrItems();
  return getZikrItemsSync().filter((item) => item.categoryId === categoryId);
}

/** Id index of the loaded corpus, rebuilt when the corpus array changes. */
let builtinIndex: { items: ZikrItem[]; byId: Map<string, ZikrItem> } | undefined;

/** A corpus zikr by id (no list scoping). O(1): lists resolve one ref per entry. */
const lookupBuiltin: BuiltinLookup = (zikrId) => {
  const items = getZikrItemsSync();
  if (builtinIndex?.items !== items) {
    const byId = new Map<string, ZikrItem>();
    for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
    builtinIndex = { items, byId };
  }
  return builtinIndex.byId.get(zikrId);
};

/**
 * A built-in list as the user arranged it: hidden items removed, extras added,
 * their order and repetition targets applied (see `lib/zikr-lists.ts`). Every
 * list consumer — screens, sessions, progress, widgets — reads through this.
 */
export function zikrByCategory(categoryId: ZikrCategoryId): ZikrItem[] {
  return applyCategoryCustomization(categoryId, builtinZikrByCategory(categoryId), lookupBuiltin);
}

/** Every entry of a built-in list for the editor, hidden ones included. */
export function zikrCategoryEntries(categoryId: ZikrCategoryId): ResolvedListEntry[] {
  return resolveCategoryEntries(categoryId, builtinZikrByCategory(categoryId), lookupBuiltin);
}

/** A custom list's items, each with its own target (counted once per day). */
export function customZikrListItems(listId: string): ZikrItem[] {
  warmZikrItems();
  return resolveCustomListItems(listId, lookupBuiltin);
}

/** What a ref would add to a list (its own text and target), or undefined if it is gone. */
export function previewZikrRef(ref: ZikrListRef): ZikrItem | undefined {
  warmZikrItems();
  return resolveRefItem("preview", ref, "anytime", lookupBuiltin);
}

/** A list-scoped item (`<scope>~zikr:<id>` / `<scope>~custom:<id>`) with its list's target. */
function getScopedZikr(id: string): ZikrItem | undefined {
  const scoped = parseScopedZikrId(id);
  if (!scoped) return undefined;
  const inList = isCustomListScope(scoped.scope)
    ? customZikrListItems(scoped.scope)
    : zikrByCategory(scoped.scope as ZikrCategoryId);
  const found = inList.find((item) => item.id === id);
  if (found) return found;
  // No longer in the list (a favorite, a history row): its content alone.
  const categoryId = isCustomListScope(scoped.scope) ? "anytime" : (scoped.scope as ZikrCategoryId);
  return resolveRefItem(scoped.scope, scoped.ref, categoryId, lookupBuiltin);
}

/** Returns a loaded zikr item, or undefined while the corpus is warming. */
export function getZikrById(id: string | undefined): ZikrItem | undefined {
  if (!id) return undefined;
  warmZikrItems();
  const builtin = lookupBuiltin(id);
  // The user's target for it in its own list, when they changed it.
  if (builtin) return withOwnListTarget(builtin);
  // Seasonal counters (Dhul-Hijjah takbir/tahlil/tahmid) reuse a bundled item's text.
  return getScopedZikr(id) ?? deriveSeasonalZikr(id, getZikrItemsSync());
}

export function zikrCategories(): Array<{
  id: ZikrCategoryId;
  label: string;
  icon: SymbolName;
  count: number;
}> {
  warmZikrItems();
  return ZIKR_CATEGORY_IDS.map((id) => ({
    id,
    label: ZIKR_CATEGORY_LABELS[id],
    icon: ZIKR_CATEGORY_ICONS[id],
    count: zikrByCategory(id).length,
  }));
}
