import { UMRAH_CHECKLIST } from "@munib-tracker/shared/content/umrah-checklist";
import { useEffect } from "react";

import { DB_KEYS } from "@/db/keys";
import { KeyedCollection } from "@/db/store";

import { createStore, useStore } from "./create-store";

/** Umrah rite checklist progress (NF-2.3) — separate from Hajj rites. */
interface CheckRow {
  id: string;
  completedAt: string;
}

const VALID_UMRAH_RITE_IDS = new Set(UMRAH_CHECKLIST.map((item) => item.id));
const collection = new KeyedCollection<CheckRow>(DB_KEYS.umrahChecklist);

/** `done` with rite `id` ticked or cleared (a new object; `done` is left untouched). */
function withRite(done: Record<string, boolean>, id: string, on: boolean): Record<string, boolean> {
  const next = { ...done };
  if (on) next[id] = true;
  else delete next[id];
  return next;
}

interface UmrahChecklistState {
  done: Record<string, boolean>;
  isReady: boolean;
  load: () => Promise<void>;
  toggle: (id: string) => Promise<void>;
  reset: () => Promise<void>;
}

export const umrahChecklistStore = createStore<UmrahChecklistState>((set, get) => ({
  done: {},
  isReady: false,

  async load() {
    // Run Hajj migration first so umrah-* rows moved from the legacy mixed blob
    // are visible before we snapshot the Umrah collection.
    const { hajjChecklistStore } = await import("./hajj-checklist-store");
    if (!hajjChecklistStore.getState().isReady) {
      await hajjChecklistStore.getState().load();
    }
    const rows = await collection.getAll();
    const done: Record<string, boolean> = {};
    for (const row of rows) {
      if (VALID_UMRAH_RITE_IDS.has(row.id)) done[row.id] = true;
    }
    set({ done, isReady: true });
  },

  async toggle(id) {
    if (!VALID_UMRAH_RITE_IDS.has(id)) return;
    // Decide and apply from the current state synchronously, so two quick taps
    // each see the other's tick (an await before `set` made the second drop the first).
    const wasDone = get().done[id] === true;
    set((s) => ({ done: withRite(s.done, id, !wasDone) }));
    try {
      // Both writes go through the collection's per-key lock, in tap order.
      if (wasDone) {
        await collection.remove(id);
      } else {
        await collection.upsert(id, { id, completedAt: new Date().toISOString() });
      }
    } catch (error) {
      set((s) => ({ done: withRite(s.done, id, wasDone) }));
      throw error;
    }
  },

  async reset() {
    set({ done: {} });
    const rows = await collection.getAll();
    if (!rows.some((row) => VALID_UMRAH_RITE_IDS.has(row.id))) return;
    await collection.mutate((map) => {
      for (const id of Object.keys(map)) {
        if (VALID_UMRAH_RITE_IDS.has(id)) delete map[id];
      }
    });
  },
}));

export function useEnsureUmrahChecklistLoaded(): void {
  useEffect(() => {
    if (!umrahChecklistStore.getState().isReady) void umrahChecklistStore.getState().load();
  }, []);
}

export function useUmrahChecklist(): Record<string, boolean> {
  return useStore(umrahChecklistStore, (s) => s.done);
}

const umrahChecklistActions = {
  load: () => umrahChecklistStore.getState().load(),
  toggle: (id: string) => umrahChecklistStore.getState().toggle(id),
  reset: () => umrahChecklistStore.getState().reset(),
} as const;

export function useUmrahChecklistActions() {
  return umrahChecklistActions;
}
