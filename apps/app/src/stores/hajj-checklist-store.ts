import { HAJJ_CHECKLIST } from "@munib-tracker/shared/content/hajj-checklist";
import { UMRAH_CHECKLIST } from "@munib-tracker/shared/content/umrah-checklist";
import { useEffect } from "react";

import { DB_KEYS } from "@/db/keys";
import { KeyedCollection, removeKey } from "@/db/store";

import { createStore, useStore } from "./create-store";

/**
 * Hajj rite checklist progress (NF-2.3). Tracks completed Hajj rite ids only.
 * Umrah rites live in `umrah-checklist-store`. On every load, legacy mixed rows
 * are partitioned (umrah-* → umrah store; non-rite educational/prep keys dropped)
 * so backup restore and cloud pulls of pre-split data stay correct without a
 * sticky flag that would survive reset/wipe.
 */
interface CheckRow {
  id: string;
  completedAt: string;
}

const VALID_HAJJ_RITE_IDS = new Set(HAJJ_CHECKLIST.map((item) => item.id));
const VALID_UMRAH_RITE_IDS = new Set(UMRAH_CHECKLIST.map((item) => item.id));
/** Pre-content-driven migrate flag — cleared once if still present. */
const LEGACY_MIGRATION_FLAG = `${DB_KEYS.hajjChecklist}::migrated_v4`;

const collection = new KeyedCollection<CheckRow>(DB_KEYS.hajjChecklist);
const umrahCollection = new KeyedCollection<CheckRow>(DB_KEYS.umrahChecklist);

/** `done` with rite `id` ticked or cleared (a new object; `done` is left untouched). */
function withRite(done: Record<string, boolean>, id: string, on: boolean): Record<string, boolean> {
  const next = { ...done };
  if (on) next[id] = true;
  else delete next[id];
  return next;
}

interface HajjChecklistState {
  done: Record<string, boolean>;
  isReady: boolean;
  load: () => Promise<void>;
  toggle: (id: string) => Promise<void>;
  reset: () => Promise<void>;
}

/** Partitions mixed Hajj/Umrah rows. Idempotent; safe after restore/sync. */
export async function migrateLegacyMixedChecklist(): Promise<void> {
  const hajjMap = await collection.getMap();
  const toMove: CheckRow[] = [];
  const toDrop: string[] = [];
  for (const [id, row] of Object.entries(hajjMap)) {
    if (id.startsWith("umrah-") && VALID_UMRAH_RITE_IDS.has(id)) {
      toMove.push(row);
    } else if (!VALID_HAJJ_RITE_IDS.has(id)) {
      toDrop.push(id);
    }
  }

  for (const row of toMove) {
    await umrahCollection.upsert(row.id, row);
  }
  if (toMove.length > 0 || toDrop.length > 0) {
    await collection.mutate((map) => {
      for (const row of toMove) delete map[row.id];
      for (const id of toDrop) delete map[id];
    });
  }

  // Drop the old sticky flag so it cannot survive reset/wipe and block a later
  // re-partition of restored/synced mixed data.
  await removeKey(LEGACY_MIGRATION_FLAG);
}

export const hajjChecklistStore = createStore<HajjChecklistState>((set, get) => ({
  done: {},
  isReady: false,

  async load() {
    await migrateLegacyMixedChecklist();
    const rows = await collection.getAll();
    const done: Record<string, boolean> = {};
    for (const row of rows) {
      if (VALID_HAJJ_RITE_IDS.has(row.id)) done[row.id] = true;
    }
    set({ done, isReady: true });
  },

  async toggle(id) {
    if (!VALID_HAJJ_RITE_IDS.has(id)) return;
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
    if (!rows.some((row) => VALID_HAJJ_RITE_IDS.has(row.id))) return;
    await collection.mutate((map) => {
      for (const id of Object.keys(map)) {
        if (VALID_HAJJ_RITE_IDS.has(id)) delete map[id];
      }
    });
  },
}));

export function useEnsureHajjChecklistLoaded(): void {
  useEffect(() => {
    if (!hajjChecklistStore.getState().isReady) void hajjChecklistStore.getState().load();
  }, []);
}

export function useHajjChecklist(): Record<string, boolean> {
  return useStore(hajjChecklistStore, (s) => s.done);
}

const hajjChecklistActions = {
  load: () => hajjChecklistStore.getState().load(),
  toggle: (id: string) => hajjChecklistStore.getState().toggle(id),
  reset: () => hajjChecklistStore.getState().reset(),
} as const;

export function useHajjChecklistActions() {
  return hajjChecklistActions;
}
