import { ZIKR_CATEGORY_IDS, ZIKR_CATEGORY_LABELS } from "@munib-tracker/shared/constants";
import type { ZikrCategoryId, ZikrItem } from "@munib-tracker/shared/types";
import type { SymbolViewProps } from "expo-symbols";
import { type ContentCorpus, loadZikrItems } from "@/lib/content-loaders";
import { deriveSeasonalZikr } from "@/lib/seasonal-zikr";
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

export function zikrByCategory(categoryId: ZikrCategoryId): ZikrItem[] {
  // Kick off async load when empty (web/native after navigation); Jest warms via setup.
  warmZikrItems();
  return getZikrItemsSync().filter((item) => item.categoryId === categoryId);
}

/** Returns a loaded zikr item, or undefined while the corpus is warming. */
export function getZikrById(id: string | undefined): ZikrItem | undefined {
  if (!id) return undefined;
  warmZikrItems();
  const items = getZikrItemsSync();
  // Seasonal counters (Dhul-Hijjah takbir/tahlil/tahmid) reuse a bundled item's text.
  return items.find((item) => item.id === id) ?? deriveSeasonalZikr(id, items);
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
