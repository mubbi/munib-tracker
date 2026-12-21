import type { ZikrCategoryId, ZikrItem } from "@munib-tracker/shared/types";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { ZikrListEditorEntry } from "@/components/zikr/zikr-list-editor";
import type { KeyedRead } from "@/hooks/use-keyed-read";
import { useUndoToast } from "@/hooks/use-undo-toast";
import { resolveTranslationField } from "@/lib/translation-locale";
import {
  builtinZikrByCategory,
  customZikrListItems,
  previewZikrRef,
  zikrCategoryEntries,
} from "@/lib/zikr";
import { zikrTarget } from "@/lib/zikr-count-key";
import {
  addCategoryExtras,
  addListItems,
  type CategoryItemSlot,
  type CustomZikrList,
  categoryItemSlot,
  customRef,
  type ListItemSlot,
  listItemSlot,
  moveListItem,
  parseScopedZikrId,
  refForItemId,
  removeCategoryExtra,
  removeListItem,
  reorderItems,
  restoreCategoryItem,
  restoreListItem,
  scopedZikrId,
  setItemTarget,
  setListItemTarget,
  toggleHiddenItem,
  withSalahFields,
  type ZikrListRef,
} from "@/lib/zikr-lists";
import { useToast } from "@/providers/toast-provider";
import { useCustomAdhkarActions } from "@/stores/custom-adhkar-store";
import { usePreferences } from "@/stores/preferences-store";
import { useZikrListsActions } from "@/stores/zikr-lists-store";

/**
 * Runs a list edit without awaiting it. The store already rolled a failed save
 * back; this says so instead of leaving an unhandled rejection.
 */
export function useZikrListSaveGuard() {
  const { t } = useTranslation();
  const toast = useToast();
  return (work: Promise<unknown>): void => {
    work.catch(() => toast.error(t("common.saveFailed")));
  };
}

/** The "Added" / "My zikr" tag of a list entry that isn't a built-in of this list. */
function useEntryTag() {
  const { t } = useTranslation();
  return (itemId: string, nativeHere: boolean): string | undefined => {
    if (nativeHere) return undefined;
    const scoped = parseScopedZikrId(itemId);
    return scoped?.kind === "custom" ? t("zikrLists.tagMine") : t("zikrLists.tagAdded");
  };
}

/** "Duplicate as my own": a personal copy of a built-in zikr the user can then edit. */
function useDuplicateAsOwn() {
  const { t } = useTranslation();
  const toast = useToast();
  const { translationLocale } = usePreferences();
  const { create } = useCustomAdhkarActions();
  return async (item: ZikrItem): Promise<ZikrListRef | null> => {
    const copy = await create({
      title: item.title,
      arabic: item.arabic,
      transliteration: item.transliteration,
      translation: resolveTranslationField(item, { translationLocale }),
      reference: item.reference,
      targetCount: zikrTarget(item),
    }).catch(() => null);
    if (!copy) {
      toast.error(t("customAdhkar.saveFailed"));
      return null;
    }
    toast.success(t("zikrLists.duplicatedToast", { title: copy.title }));
    return customRef(copy.id);
  };
}

/**
 * Edit mode for a built-in list: its entries (hidden ones included) and the
 * actions on them. Text never changes — only visibility, order, targets and
 * extra items (§ user decision: count / order / hide).
 */
export function useCategoryListEditing(categoryId: ZikrCategoryId, read: KeyedRead) {
  const undoToast = useUndoToast();
  const { editCategory, resetCategory } = useZikrListsActions();
  const duplicateAsOwn = useDuplicateAsOwn();
  const tagFor = useEntryTag();
  const guard = useZikrListSaveGuard();

  const resolved = useMemo(() => read(() => zikrCategoryEntries(categoryId)), [categoryId, read]);
  const nativeIds = useMemo(
    () => new Set(read(() => builtinZikrByCategory(categoryId)).map((item) => item.id)),
    [categoryId, read],
  );

  const entries: ZikrListEditorEntry[] = resolved.map((entry) => ({
    id: entry.item.id,
    title: entry.item.title,
    tag: tagFor(entry.item.id, entry.native),
    target: zikrTarget(entry.item),
    hidden: entry.hidden,
    native: entry.native,
    canDuplicate: entry.native || parseScopedZikrId(entry.item.id)?.kind === "zikr",
  }));
  const ids = entries.map((entry) => entry.id);
  const presentRefs = new Set(entries.map((entry) => refForItemId(entry.id)));

  const findItem = (id: string) => resolved.find((entry) => entry.item.id === id);

  return {
    entries,
    presentRefs,
    move: (id: string, delta: -1 | 1) =>
      guard(editCategory(categoryId, (c) => reorderItems(c, ids, id, delta))),
    setTarget: (id: string, target: number) => {
      const entry = findItem(id);
      if (!entry) return;
      guard(editCategory(categoryId, (c) => setItemTarget(c, id, target, entry.defaultTarget)));
    },
    toggleHidden: (id: string) => guard(editCategory(categoryId, (c) => toggleHiddenItem(c, id))),
    remove: (id: string) => {
      const entry = findItem(id);
      // Taken as it is removed: Undo puts it back in its place, with its target
      // and (after salah) the salah it follows.
      let slot: CategoryItemSlot | undefined;
      guard(
        undoToast.run({
          do: () =>
            editCategory(categoryId, (c) => {
              slot = categoryItemSlot(c, id);
              return removeCategoryExtra(c, id);
            }),
          undo: () =>
            guard(editCategory(categoryId, (c) => (slot ? restoreCategoryItem(c, slot) : c))),
          messageKey: "zikrLists.removedToast",
          messageOptions: { title: entry?.item.title ?? "" },
        }),
      );
    },
    add: (refs: ZikrListRef[]) =>
      editCategory(categoryId, (c) => addCategoryExtras(c, refs, nativeIds)),
    /**
     * Copy it, put the copy where the original was, and take the original out
     * of view (a built-in is hidden, an added one removed).
     */
    duplicate: async (id: string) => {
      const entry = findItem(id);
      if (!entry) return;
      const ref = await duplicateAsOwn(entry.item);
      if (!ref) return;
      const copyId = scopedZikrId(categoryId, ref);
      const saved = editCategory(categoryId, (c) => {
        const added = addCategoryExtras(c, [ref], nativeIds);
        // After salah, the copy follows the same salah (and per-salah targets) as the original.
        const { prayers, prayerTargets, optional, optionalPrayers } = entry.item;
        const withCopy =
          categoryId === "after_prayer"
            ? withSalahFields(added, copyId, { prayers, prayerTargets, optional, optionalPrayers })
            : added;
        const next = entry.native
          ? { ...withCopy, hidden: [...new Set([...withCopy.hidden, id])] }
          : removeCategoryExtra(withCopy, id);
        const order = ids.flatMap((orderId) =>
          orderId !== id ? [orderId] : entry.native ? [orderId, copyId] : [copyId],
        );
        return { ...next, order };
      });
      guard(saved);
      await saved.catch(() => undefined);
    },
    /** Rejects on a failed save (the confirm dialog shows it). */
    reset: () => resetCategory(categoryId),
  };
}

/** Edit mode for a custom list. */
export function useCustomListEditing(list: CustomZikrList | undefined, read: KeyedRead) {
  const undoToast = useUndoToast();
  const { editList } = useZikrListsActions();
  const duplicateAsOwn = useDuplicateAsOwn();
  const tagFor = useEntryTag();
  const guard = useZikrListSaveGuard();
  const listId = list?.id;

  const items = useMemo(
    () => (listId ? read(() => customZikrListItems(listId)) : []),
    [listId, read],
  );

  const entries: ZikrListEditorEntry[] = items.map((item) => ({
    id: item.id,
    title: item.title,
    tag: tagFor(item.id, false),
    target: zikrTarget(item),
    canDuplicate: parseScopedZikrId(item.id)?.kind === "zikr",
  }));
  const presentRefs = new Set(list?.items.map((item) => item.ref) ?? []);

  const edit = (change: (draft: CustomZikrList) => CustomZikrList) =>
    listId ? editList(listId, change) : Promise.resolve();

  return {
    entries,
    presentRefs,
    move: (id: string, delta: -1 | 1) =>
      guard(edit((l) => moveListItem(l, refForItemId(id), delta))),
    setTarget: (id: string, target: number) =>
      guard(edit((l) => setListItemTarget(l, refForItemId(id), target))),
    remove: (id: string) => {
      const ref = refForItemId(id);
      const title = items.find((item) => item.id === id)?.title ?? "";
      // Back in its place with its target; edits made since then stay.
      let slot: ListItemSlot | undefined;
      guard(
        undoToast.run({
          do: () =>
            edit((l) => {
              slot = listItemSlot(l, ref);
              return removeListItem(l, ref);
            }),
          undo: () => guard(edit((l) => (slot ? restoreListItem(l, slot) : l))),
          messageKey: "zikrLists.removedToast",
          messageOptions: { title },
        }),
      );
    },
    add: (refs: ZikrListRef[]) =>
      edit((l) =>
        addListItems(
          l,
          refs.map((ref) => ({ ref, target: defaultTargetForRef(ref, read) })),
        ),
      ),
    /** Swap a built-in item for a personal copy in the same place. */
    duplicate: async (id: string) => {
      const item = items.find((entry) => entry.id === id);
      if (!item) return;
      const ref = await duplicateAsOwn(item);
      if (!ref) return;
      const original = refForItemId(id);
      const saved = edit((l) => ({
        ...l,
        items: l.items.map((entry) => (entry.ref === original ? { ...entry, ref } : entry)),
      }));
      guard(saved);
      await saved.catch(() => undefined);
    },
  };
}

/** A new list entry starts at its zikr's own target. */
function defaultTargetForRef(ref: ZikrListRef, read: KeyedRead): number {
  const item = read(() => previewZikrRef(ref));
  return item ? zikrTarget(item) : 1;
}
