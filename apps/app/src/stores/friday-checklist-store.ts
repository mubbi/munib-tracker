import { useEffect } from "react";

import { DB_KEYS } from "@/db/keys";
import { KeyedCollection } from "@/db/store";

import { createStore, useStore } from "./create-store";

/**
 * Friday / Jumu'ah checklist progress — date-scoped toggles
 * (`${itemId}::${YYYY-MM-DD}`). Content ids live in
 * `@munib-tracker/shared` (`FRIDAY_CHECKLIST`); this store only tracks which
 * items were marked done on which Friday. Synced as blob entity
 * `friday_checklist`.
 */
export interface FridayCheckRow {
  id: string;
  date: string;
  completedAt: string;
}

export function fridayCheckKey(itemId: string, date: string): string {
  return `${itemId}::${date}`;
}

const collection = new KeyedCollection<FridayCheckRow>(DB_KEYS.fridayChecklist);

/** `done` with `key` ticked or cleared (a new object; `done` is left untouched). */
function withKey(done: Record<string, boolean>, key: string, on: boolean): Record<string, boolean> {
  const next = { ...done };
  if (on) next[key] = true;
  else delete next[key];
  return next;
}

interface FridayChecklistState {
  /** Composite key → true when completed. */
  done: Record<string, boolean>;
  isReady: boolean;
  load: () => Promise<void>;
  toggle: (itemId: string, date: string) => Promise<void>;
  resetDate: (date: string) => Promise<void>;
}

export const fridayChecklistStore = createStore<FridayChecklistState>((set, get) => ({
  done: {},
  isReady: false,

  async load() {
    const rows = await collection.getAll();
    set({
      done: Object.fromEntries(rows.map((row) => [fridayCheckKey(row.id, row.date), true])),
      isReady: true,
    });
  },

  async toggle(itemId, date) {
    const key = fridayCheckKey(itemId, date);
    // Decide and apply from the current state synchronously, so two quick taps
    // each see the other's tick (an await before `set` made the second drop the first).
    const wasDone = get().done[key] === true;
    set((s) => ({ done: withKey(s.done, key, !wasDone) }));
    try {
      // Both writes go through the collection's per-key lock, in tap order.
      if (wasDone) {
        await collection.remove(key);
      } else {
        await collection.upsert(key, {
          id: itemId,
          date,
          completedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      set((s) => ({ done: withKey(s.done, key, wasDone) }));
      throw error;
    }
  },

  async resetDate(date) {
    const suffix = `::${date}`;
    set((s) => ({
      done: Object.fromEntries(Object.entries(s.done).filter(([key]) => !key.endsWith(suffix))),
    }));
    const stored = await collection.getAll();
    if (!stored.some((row) => row.date === date)) return;
    await collection.mutate((map) => {
      for (const [key, row] of Object.entries(map)) {
        if (row.date === date) delete map[key];
      }
    });
  },
}));

export function useEnsureFridayChecklistLoaded(): void {
  useEffect(() => {
    if (!fridayChecklistStore.getState().isReady) void fridayChecklistStore.getState().load();
  }, []);
}

export function useFridayChecklist(): Record<string, boolean> {
  return useStore(fridayChecklistStore, (s) => s.done);
}

export function useFridayChecklistForDate(date: string): Record<string, boolean> {
  const done = useFridayChecklist();
  const forDate: Record<string, boolean> = {};
  const suffix = `::${date}`;
  for (const [key, value] of Object.entries(done)) {
    if (value && key.endsWith(suffix)) {
      const itemId = key.slice(0, -suffix.length);
      forDate[itemId] = true;
    }
  }
  return forDate;
}

const fridayChecklistActions = {
  load: () => fridayChecklistStore.getState().load(),
  toggle: (itemId: string, date: string) => fridayChecklistStore.getState().toggle(itemId, date),
  resetDate: (date: string) => fridayChecklistStore.getState().resetDate(date),
} as const;

export function useFridayChecklistActions() {
  return fridayChecklistActions;
}
