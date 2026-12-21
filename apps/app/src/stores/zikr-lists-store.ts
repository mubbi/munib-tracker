import {
  OBLIGATORY_PRAYERS,
  WITR_PRAYER,
  ZIKR_CATEGORY_IDS,
  ZIKR_CATEGORY_SET,
} from "@munib-tracker/shared/constants";
import type { AfterSalahPrayer, ZikrCategoryId } from "@munib-tracker/shared/types";
import { addDays } from "@munib-tracker/shared/utils";
import { useEffect } from "react";
import { createId } from "@/db/id";
import { DB_KEYS } from "@/db/keys";
import { KeyedCollection } from "@/db/store";
import { type KeyedRead, useKeyedRead } from "@/hooks/use-keyed-read";
import { requestReminderReschedule } from "@/lib/notifications/reschedule";
import {
  type AdhkarDayResult,
  type AdhkarPlacement,
  type AdhkarSlots,
  type AfterSalahFields,
  type CustomZikrList,
  type CustomZikrListItem,
  clampTarget,
  isReminderTime,
  isZikrListRef,
  placeInCategory,
  placeInList,
  restoreCategoryItem,
  restoreListItem,
  salahFields,
  setZikrListsSnapshot,
  type ZikrListCustomization,
  type ZikrListRef,
} from "@/lib/zikr-lists";
import { stableStringify } from "@/sync/blob-items";
import { createStore, useStore } from "./create-store";
import { customAdhkarStore } from "./custom-adhkar-store";

/**
 * Personal adhkar lists — edits to the built-in lists (hide / order / targets /
 * extras) and the user's own lists — plus each past day's frozen set results.
 * Stored as one keyed collection (one record per list / day) and cloud-synced as
 * the `zikr_lists` blob, merged record by record (`ITEM_MERGE_DEPTH` in
 * `sync/blob-sync.ts`): the newer edit of a record wins. Resolution lives in
 * `lib/zikr-lists.ts`; this store only persists and publishes.
 */
type CategoryRecord = ZikrListCustomization & { kind: "category"; id: string };
type ListRecord = CustomZikrList & { kind: "list" };
/**
 * One adhkar day's results, written while that day is current and never after
 * (§ history is frozen: editing a list later never rewrites past days). Compact
 * on disk — `[completed, total, started]` per set — since a year of days syncs.
 */
type DayRecord = {
  kind: "day";
  id: string;
  date: string;
  sets: Record<string, [number, number, 0 | 1]>;
  updatedAt: string;
};
type ZikrListsRecord = CategoryRecord | ListRecord | DayRecord;

/** Frozen days kept (and synced); older days fall back to recomputing. */
export const ADHKAR_DAY_RETENTION_DAYS = 400;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayRecordId = (date: string) => `day:${date}`;

function decodeDay(sets: DayRecord["sets"]): AdhkarDayResult {
  const out: AdhkarDayResult = {};
  for (const [key, [completed, total, started]] of Object.entries(sets)) {
    out[key] = { completed, total, started: started === 1 };
  }
  return out;
}

function encodeDay(result: AdhkarDayResult): DayRecord["sets"] {
  const out: DayRecord["sets"] = {};
  for (const [key, set] of Object.entries(result)) {
    out[key] = [set.completed, set.total, set.started ? 1 : 0];
  }
  return out;
}

function daySets(value: unknown): DayRecord["sets"] | null {
  if (!value || typeof value !== "object") return null;
  const out: DayRecord["sets"] = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(raw) || raw.length !== 3) continue;
    const [completed, total, started] = raw;
    if (!Number.isInteger(completed) || !Number.isInteger(total)) continue;
    if (completed < 0 || total < 0) continue;
    out[key] = [Math.min(completed, total), total, started === 1 ? 1 : 0];
  }
  return out;
}

/**
 * What the reminders read from the lists: a change re-arms them. An empty list
 * gets no reminder, so gaining its first zikr (or losing its last) counts too.
 */
function reminderSignature(lists: readonly CustomZikrList[]): string {
  return lists
    .filter((list) => list.reminderTime)
    .map((list) => `${list.id}@${list.reminderTime}:${list.items.length > 0}:${list.title}`)
    .join("|");
}

/** Same content, whatever the key order or `updatedAt` (a no-op edit writes nothing). */
function sameContent<T extends { updatedAt: string }>(a: T, b: T): boolean {
  return stableStringify({ ...a, updatedAt: "" }) === stableStringify({ ...b, updatedAt: "" });
}

const collection = new KeyedCollection<ZikrListsRecord>(DB_KEYS.zikrLists);

const categoryRecordId = (categoryId: ZikrCategoryId) => `category:${categoryId}`;

function now(): string {
  return new Date().toISOString();
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function targetMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(value as Record<string, unknown>)) {
    if (typeof n === "number" && Number.isFinite(n)) out[id] = clampTarget(n);
  }
  return out;
}

const SALAH_IDS = new Set<string>([...OBLIGATORY_PRAYERS, WITR_PRAYER]);

function salahList(value: unknown): AfterSalahPrayer[] {
  return stringList(value).filter((id): id is AfterSalahPrayer => SALAH_IDS.has(id));
}

/** Per item: only known salah ids and finite targets survive. */
function afterSalahMap(value: unknown): Record<string, AfterSalahFields> | undefined {
  if (!value || typeof value !== "object") return undefined;
  const out: Record<string, AfterSalahFields> = {};
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const fields = raw as Record<string, unknown>;
    const prayerTargets: AfterSalahFields["prayerTargets"] = {};
    for (const [prayer, n] of Object.entries(targetMap(fields.prayerTargets))) {
      if (SALAH_IDS.has(prayer)) prayerTargets[prayer as AfterSalahPrayer] = n;
    }
    const kept = salahFields({
      prayers: salahList(fields.prayers),
      prayerTargets,
      optional: fields.optional === true,
      optionalPrayers: salahList(fields.optionalPrayers),
    });
    if (Object.keys(kept).length) out[id] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Synced data can come from any build: keep only well-formed records. */
function parseRecord(raw: unknown): ZikrListsRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const updatedAt = typeof record.updatedAt === "string" ? record.updatedAt : now();
  if (record.kind === "category") {
    const categoryId = record.categoryId;
    if (typeof categoryId !== "string" || !ZIKR_CATEGORY_SET.has(categoryId)) return null;
    const order = stringList(record.order);
    const afterSalah = afterSalahMap(record.afterSalah);
    return {
      kind: "category",
      id: categoryRecordId(categoryId as ZikrCategoryId),
      categoryId: categoryId as ZikrCategoryId,
      hidden: stringList(record.hidden),
      ...(order.length ? { order } : {}),
      targets: targetMap(record.targets),
      extras: [...new Set(stringList(record.extras).filter(isZikrListRef))],
      ...(afterSalah ? { afterSalah } : {}),
      updatedAt,
    };
  }
  if (record.kind === "list" && typeof record.id === "string" && record.id) {
    // One entry per zikr: a list holds each ref once (the first one wins).
    const seen = new Set<string>();
    const items: CustomZikrListItem[] = Array.isArray(record.items)
      ? record.items.flatMap((item) => {
          const entry = item as Partial<CustomZikrListItem> | null;
          if (!entry || !isZikrListRef(entry.ref) || seen.has(entry.ref)) return [];
          seen.add(entry.ref);
          return [{ ref: entry.ref, target: clampTarget(Number(entry.target ?? 1)) }];
        })
      : [];
    return {
      kind: "list",
      id: record.id,
      title: typeof record.title === "string" ? record.title : "",
      items,
      ...(isReminderTime(record.reminderTime) ? { reminderTime: record.reminderTime } : {}),
      createdAt: typeof record.createdAt === "string" ? record.createdAt : updatedAt,
      updatedAt,
    };
  }
  if (record.kind === "day" && typeof record.date === "string" && DATE_RE.test(record.date)) {
    const sets = daySets(record.sets);
    if (!sets) return null;
    return { kind: "day", id: dayRecordId(record.date), date: record.date, sets, updatedAt };
  }
  return null;
}

function stripKind<T extends { kind: string }>(record: T): Omit<T, "kind"> {
  const { kind: _kind, ...rest } = record;
  return rest;
}

interface ZikrListsState {
  customizations: Partial<Record<ZikrCategoryId, ZikrListCustomization>>;
  /** Oldest first (creation order). */
  lists: CustomZikrList[];
  /** Frozen results of past adhkar days (and today's so far), by date. */
  days: Record<string, AdhkarDayResult>;
  isReady: boolean;
  /** Bumped on every change (and on personal-adhkar edits) — screen memo key. */
  version: number;
  load: () => Promise<void>;
  /** Applies `edit` to a built-in list's customization (created on first edit). */
  editCategory: (
    categoryId: ZikrCategoryId,
    edit: (draft: ZikrListCustomization) => ZikrListCustomization,
  ) => Promise<void>;
  resetCategory: (categoryId: ZikrCategoryId) => Promise<void>;
  createList: (title: string, items?: CustomZikrListItem[]) => Promise<CustomZikrList>;
  /** Applies `edit` to a custom list (no-op when it no longer exists). */
  editList: (id: string, edit: (draft: CustomZikrList) => CustomZikrList) => Promise<void>;
  deleteList: (id: string) => Promise<CustomZikrList | undefined>;
  /** Undo after delete: puts the list back under the same id. */
  restoreList: (list: CustomZikrList) => Promise<void>;
  /**
   * Puts a personal zikr in exactly these lists (and takes it out of the others):
   * one zikr, many lists — never a copy per list. New list entries start at `target`.
   */
  placeAdhkar: (adhkarId: string, placement: AdhkarPlacement, target: number) => Promise<void>;
  /**
   * Undo after a personal zikr was deleted: puts it back in every list it was
   * in, at its place, with its targets, order and salah fields (`adhkarSlots`).
   */
  restoreAdhkarSlots: (slots: AdhkarSlots) => Promise<void>;
  /**
   * Saves the current adhkar day's set results (no-op when unchanged) and drops
   * days past {@link ADHKAR_DAY_RETENTION_DAYS}. Only ever called for today.
   */
  recordDay: (date: string, result: AdhkarDayResult) => Promise<void>;
}

function publish(state: Pick<ZikrListsState, "customizations" | "lists">): void {
  setZikrListsSnapshot({
    customizations: state.customizations,
    lists: state.lists,
    adhkar: customAdhkarStore.getState().items,
  });
}

function sortLists(lists: CustomZikrList[]): CustomZikrList[] {
  return [...lists].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function emptyCustomization(categoryId: ZikrCategoryId): ZikrListCustomization {
  return { categoryId, hidden: [], targets: {}, extras: [], updatedAt: now() };
}

export const zikrListsStore = createStore<ZikrListsState>((set, get) => {
  const commit = (next: Pick<ZikrListsState, "customizations" | "lists">) => {
    const before = get();
    publish(next);
    set({ ...next, version: before.version + 1 });
    // A list reminder was added, moved, renamed or removed: re-arm the reminders
    // (not on the first load — the reminder pass reads the lists itself).
    if (before.isReady && reminderSignature(before.lists) !== reminderSignature(next.lists)) {
      requestReminderReschedule();
    }
  };

  /**
   * Edits land in memory at once (the next tap already sees them: two quick
   * hides both stick) and reach the disk one at a time, in order. A failed
   * write rejects to its caller (which says "Couldn't save") and re-reads the
   * disk, so memory never keeps an edit that was not stored.
   */
  let writes: Promise<void> = Promise.resolve();
  const persist = (write: () => Promise<void>): Promise<void> => {
    const run = writes.then(write);
    writes = run.catch(() => {
      void get()
        .load()
        .catch(() => undefined);
    });
    return run;
  };
  /** Waits until every queued write has settled, including ones queued meanwhile. */
  const drainWrites = async () => {
    let pending: Promise<void>;
    do {
      pending = writes;
      await pending;
    } while (pending !== writes);
  };
  const writeCategory = (customization: ZikrListCustomization) =>
    persist(async () => {
      const id = categoryRecordId(customization.categoryId);
      await collection.upsert(id, { ...customization, kind: "category", id });
    });
  const writeList = (list: CustomZikrList) =>
    persist(async () => {
      await collection.upsert(list.id, { ...list, kind: "list" });
    });

  /**
   * Edits several records in one commit; only records whose content changes are
   * written. `categoryEdit` returns `undefined` to leave a category alone (and
   * create no record for it).
   */
  const editRecords = async (
    categoryEdit: (
      categoryId: ZikrCategoryId,
      current: ZikrListCustomization | undefined,
    ) => ZikrListCustomization | undefined,
    listEdit: (list: CustomZikrList) => CustomZikrList,
  ): Promise<void> => {
    // Never build a category from an empty record before the stored ones are in.
    if (!get().isReady) await get().load();
    const customizations = { ...get().customizations };
    const changedCategories: ZikrListCustomization[] = [];
    for (const categoryId of ZIKR_CATEGORY_IDS) {
      const current = customizations[categoryId];
      const edited = categoryEdit(categoryId, current);
      if (!edited || (current && sameContent(edited, current))) continue;
      const next = { ...edited, categoryId, updatedAt: now() };
      customizations[categoryId] = next;
      changedCategories.push(next);
    }
    const changedLists: CustomZikrList[] = [];
    const lists = get().lists.map((list) => {
      const edited = listEdit(list);
      if (edited === list || sameContent(edited, list)) return list;
      const next = { ...edited, id: list.id, updatedAt: now() };
      changedLists.push(next);
      return next;
    });
    if (!changedCategories.length && !changedLists.length) return;
    commit({ customizations, lists });
    await Promise.all([...changedCategories.map(writeCategory), ...changedLists.map(writeList)]);
  };

  const nextCategory = (
    categoryId: ZikrCategoryId,
    edit: (draft: ZikrListCustomization) => ZikrListCustomization,
  ): ZikrListCustomization => {
    const current = get().customizations[categoryId] ?? emptyCustomization(categoryId);
    return { ...edit(current), categoryId, updatedAt: now() };
  };
  const nextList = (
    existing: CustomZikrList,
    edit: (draft: CustomZikrList) => CustomZikrList,
  ): CustomZikrList => {
    const edited = edit(existing);
    return { ...edited, id: existing.id, title: edited.title.trim(), updatedAt: now() };
  };

  return {
    customizations: {},
    lists: [],
    days: {},
    isReady: false,
    version: 0,

    async load() {
      await drainWrites();
      const map = await collection.getMap();
      const customizations: Partial<Record<ZikrCategoryId, ZikrListCustomization>> = {};
      const lists: CustomZikrList[] = [];
      const days: Record<string, AdhkarDayResult> = {};
      for (const raw of Object.values(map)) {
        const record = parseRecord(raw);
        if (!record) continue;
        if (record.kind === "category") {
          const { id: _id, ...customization } = stripKind(record);
          customizations[record.categoryId] = customization;
        } else if (record.kind === "day") days[record.date] = decodeDay(record.sets);
        else lists.push(stripKind(record));
      }
      commit({ customizations, lists: sortLists(lists) });
      set({ days, isReady: true });
    },

    editCategory(categoryId, edit) {
      // Never build a customization from an empty record over a stored one.
      if (!get().isReady) {
        return get()
          .load()
          .then(() => get().editCategory(categoryId, edit));
      }
      const next = nextCategory(categoryId, edit);
      commit({
        customizations: { ...get().customizations, [categoryId]: next },
        lists: get().lists,
      });
      return writeCategory(next);
    },

    resetCategory(categoryId) {
      const { [categoryId]: _removed, ...rest } = get().customizations;
      commit({ customizations: rest, lists: get().lists });
      return persist(() => collection.remove(categoryRecordId(categoryId)));
    },

    async createList(title, items = []) {
      const timestamp = now();
      const list: CustomZikrList = {
        id: createId("zlist"),
        title: title.trim(),
        items,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      commit({ customizations: get().customizations, lists: sortLists([...get().lists, list]) });
      await writeList(list);
      return list;
    },

    editList(id, edit) {
      const existing = get().lists.find((list) => list.id === id);
      if (!existing) return Promise.resolve();
      const next = nextList(existing, edit);
      commit({
        customizations: get().customizations,
        lists: get().lists.map((list) => (list.id === id ? next : list)),
      });
      return writeList(next);
    },

    async deleteList(id) {
      const existing = get().lists.find((list) => list.id === id);
      commit({
        customizations: get().customizations,
        lists: get().lists.filter((list) => list.id !== id),
      });
      await persist(() => collection.remove(id));
      return existing;
    },

    restoreList(list) {
      if (get().lists.some((entry) => entry.id === list.id)) return Promise.resolve();
      // A fresh `updatedAt`: the restored list is a newer edit than the delete it undoes.
      const restored = { ...list, updatedAt: now() };
      commit({
        customizations: get().customizations,
        lists: sortLists([...get().lists, restored]),
      });
      return writeList(restored);
    },

    placeAdhkar(adhkarId, placement, target) {
      const included = new Set(placement.categories);
      const listIds = new Set(placement.lists);
      return editRecords(
        (categoryId, current) =>
          // Nothing to take it out of, and not asked for: no record to create.
          !current && !included.has(categoryId)
            ? undefined
            : placeInCategory(
                current ?? emptyCustomization(categoryId),
                adhkarId,
                included.has(categoryId),
                placement.afterSalahPrayers,
              ),
        (list) => placeInList(list, adhkarId, listIds.has(list.id), target),
      );
    },

    restoreAdhkarSlots(slots) {
      return editRecords(
        (categoryId, current) => {
          const slot = slots.categories[categoryId];
          return slot
            ? restoreCategoryItem(current ?? emptyCustomization(categoryId), slot)
            : undefined;
        },
        (list) => {
          const slot = slots.lists[list.id];
          return slot ? restoreListItem(list, slot) : list;
        },
      );
    },

    async recordDay(date, result) {
      if (!DATE_RE.test(date)) return;
      if (!get().isReady) await get().load();
      const days = get().days;
      if (stableStringify(days[date] ?? null) === stableStringify(result)) return;
      const cutoff = addDays(date, -ADHKAR_DAY_RETENTION_DAYS);
      const expired = Object.keys(days).filter((day) => day < cutoff);
      const next = { ...days, [date]: result };
      for (const day of expired) delete next[day];
      set({ days: next });
      const record: DayRecord = {
        kind: "day",
        id: dayRecordId(date),
        date,
        sets: encodeDay(result),
        updatedAt: now(),
      };
      await persist(async () => {
        await collection.upsert(record.id, record);
        for (const day of expired) await collection.remove(dayRecordId(day));
      });
    },
  };
});

// Personal adhkar feed list items: re-publish when one is added, edited or deleted.
let publishedAdhkar = customAdhkarStore.getState().items;
customAdhkarStore.subscribe(() => {
  const { items } = customAdhkarStore.getState();
  if (items === publishedAdhkar) return;
  publishedAdhkar = items;
  const state = zikrListsStore.getState();
  publish(state);
  zikrListsStore.setState({ version: state.version + 1 });
});

/** Loads the lists and the personal adhkar they can hold (both needed to resolve a list). */
export function ensureZikrListsLoaded(): Promise<void> {
  const loads: Promise<void>[] = [];
  if (!zikrListsStore.getState().isReady) loads.push(zikrListsStore.getState().load());
  if (!customAdhkarStore.getState().isReady) loads.push(customAdhkarStore.getState().load());
  return Promise.all(loads).then(() => undefined);
}

export function useEnsureZikrListsLoaded(): void {
  useEffect(() => {
    void ensureZikrListsLoaded();
  }, []);
}

/** Frozen per-day adhkar set results (statistics history). */
export function useAdhkarDayResults(): Record<string, AdhkarDayResult> {
  return useStore(zikrListsStore, (s) => s.days);
}

/** Bumped on every list change — a trigger for effects that rebuild from the lists. */
export function useZikrListsVersion(): number {
  return useStore(zikrListsStore, (s) => s.version);
}

export function useZikrListsReady(): boolean {
  return useStore(zikrListsStore, (s) => s.isReady);
}

/**
 * Compiler-proof reader for list-dependent lookups (`zikrByCategory`,
 * `sessionItems`, progress helpers): re-keys when a list changes, and on any
 * extra parts (e.g. the corpus-ready flag).
 *
 * `const read = useZikrListsRead(corpusReady);`
 * `useMemo(() => read(() => zikrByCategory(id)), [read, id])`
 */
export function useZikrListsRead(...parts: Array<string | number | boolean>): KeyedRead {
  const version = useStore(zikrListsStore, (s) => s.version);
  return useKeyedRead(version, parts.join("|"));
}

export function useCustomZikrLists(): CustomZikrList[] {
  return useStore(zikrListsStore, (s) => s.lists);
}

export function useCustomZikrList(id: string | undefined): CustomZikrList | undefined {
  return useStore(zikrListsStore, (s) => (id ? s.lists.find((list) => list.id === id) : undefined));
}

export function useCategoryCustomization(
  categoryId: ZikrCategoryId,
): ZikrListCustomization | undefined {
  return useStore(zikrListsStore, (s) => s.customizations[categoryId]);
}

const zikrListsActions = {
  editCategory: (
    categoryId: ZikrCategoryId,
    edit: (draft: ZikrListCustomization) => ZikrListCustomization,
  ) => zikrListsStore.getState().editCategory(categoryId, edit),
  resetCategory: (categoryId: ZikrCategoryId) =>
    zikrListsStore.getState().resetCategory(categoryId),
  createList: (title: string, items?: CustomZikrListItem[]) =>
    zikrListsStore.getState().createList(title, items),
  editList: (id: string, edit: (draft: CustomZikrList) => CustomZikrList) =>
    zikrListsStore.getState().editList(id, edit),
  deleteList: (id: string) => zikrListsStore.getState().deleteList(id),
  restoreList: (list: CustomZikrList) => zikrListsStore.getState().restoreList(list),
  placeAdhkar: (adhkarId: string, placement: AdhkarPlacement, target: number) =>
    zikrListsStore.getState().placeAdhkar(adhkarId, placement, target),
  restoreAdhkarSlots: (slots: AdhkarSlots) => zikrListsStore.getState().restoreAdhkarSlots(slots),
} as const;

export function useZikrListsActions() {
  return zikrListsActions;
}

export type { ZikrListRef };
