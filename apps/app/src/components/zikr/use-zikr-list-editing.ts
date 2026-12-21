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
  type CustomZikrList,
  customRef,
  moveListItem,
  parseScopedZikrId,
  refForItemId,
  removeCategoryExtra,
  removeListItem,
  reorderItems,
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
      void editCategory(categoryId, (c) => reorderItems(c, ids, id, delta)),
    setTarget: (id: string, target: number) => {
      const entry = findItem(id);
      if (!entry) return;
      void editCategory(categoryId, (c) => setItemTarget(c, id, target, entry.defaultTarget));
    },
    toggleHidden: (id: string) => void editCategory(categoryId, (c) => toggleHiddenItem(c, id)),
    remove: (id: string) => {
      const entry = findItem(id);
      void undoToast.run({
        do: () => editCategory(categoryId, (c) => removeCategoryExtra(c, id)),
        // Undo puts the ref back at the end (and its target, if it had one).
        undo: () =>
          editCategory(categoryId, (c) => {
            const restored = addCategoryExtras(c, [refForItemId(id)], nativeIds);
            return entry && entry.defaultTarget !== zikrTarget(entry.item)
              ? setItemTarget(restored, id, zikrTarget(entry.item), entry.defaultTarget)
              : restored;
          }),
        messageKey: "zikrLists.removedToast",
        messageOptions: { title: entry?.item.title ?? "" },
      });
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
      await editCategory(categoryId, (c) => {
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
    },
    reset: () => resetCategory(categoryId),
  };
}

/** Edit mode for a custom list. */
export function useCustomListEditing(list: CustomZikrList | undefined, read: KeyedRead) {
  const undoToast = useUndoToast();
  const { editList } = useZikrListsActions();
  const duplicateAsOwn = useDuplicateAsOwn();
  const tagFor = useEntryTag();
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
    move: (id: string, delta: -1 | 1) => void edit((l) => moveListItem(l, refForItemId(id), delta)),
    setTarget: (id: string, target: number) =>
      void edit((l) => setListItemTarget(l, refForItemId(id), target)),
    remove: (id: string) => {
      const ref = refForItemId(id);
      const index = list?.items.findIndex((item) => item.ref === ref) ?? -1;
      const removed = index >= 0 ? list?.items[index] : undefined;
      const title = items.find((item) => item.id === id)?.title ?? "";
      void undoToast.run({
        do: () => edit((l) => removeListItem(l, ref)),
        // Back in its place with its target; edits made since then stay.
        undo: () =>
          edit((l) => {
            if (!removed || l.items.some((item) => item.ref === ref)) return l;
            const items = [...l.items];
            items.splice(Math.min(index, items.length), 0, removed);
            return { ...l, items };
          }),
        messageKey: "zikrLists.removedToast",
        messageOptions: { title },
      });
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
      await edit((l) => ({
        ...l,
        items: l.items.map((entry) => (entry.ref === original ? { ...entry, ref } : entry)),
      }));
    },
  };
}

/** A new list entry starts at its zikr's own target. */
function defaultTargetForRef(ref: ZikrListRef, read: KeyedRead): number {
  const item = read(() => previewZikrRef(ref));
  return item ? zikrTarget(item) : 1;
}
