import { useEffect } from "react";

import { DB_KEYS } from "@/db/keys";
import { KeyedCollection } from "@/db/store";
import { migrateLegacyWhiteDaysChecklist } from "@/lib/white-days-migration";

import { createStore, useStore } from "./create-store";
import { voluntaryFastingStore } from "./voluntary-fasting-store";

/**
 * LEGACY (kept readable, local only). The tracker's White Days checklist
 * now reads and writes the voluntary-fasting log (NF-3.2, one record of a
 * fast); `load()` folds these rows into it via `migrateLegacyWhiteDaysChecklist`.
 * The UI no longer writes here.
 *
 * White Days (Ayyām al-Bīḍ) fasting checklist progress — month-scoped toggles
 * (`${itemId}::${hijriYear}-${hijriMonth}`). Unlike the Friday checklist (which
 * is scoped to a single Gregorian day), the White Days span the 13th–15th of a
 * Hijri month, so all three rows share one month bucket. Content ids live in
 * `@munib-tracker/shared` (`WHITE_DAYS_CHECKLIST`); this store only tracks which
 * days were marked fasted in which Hijri month. No longer synced: the
 * `white_days_checklist` sync entity is retired (the API ignores it).
 */
export interface WhiteDaysCheckRow {
  id: string;
  /** Hijri month key, e.g. "1448-2". */
  monthKey: string;
  completedAt: string;
}

export function whiteDaysCheckKey(itemId: string, monthKey: string): string {
  return `${itemId}::${monthKey}`;
}

const collection = new KeyedCollection<WhiteDaysCheckRow>(DB_KEYS.whiteDaysChecklist);

/** `done` with `key` ticked or cleared (a new object; `done` is left untouched). */
function withKey(done: Record<string, boolean>, key: string, on: boolean): Record<string, boolean> {
  const next = { ...done };
  if (on) next[key] = true;
  else delete next[key];
  return next;
}

interface WhiteDaysChecklistState {
  /** Composite key → true when completed. */
  done: Record<string, boolean>;
  isReady: boolean;
  load: () => Promise<void>;
  toggle: (itemId: string, monthKey: string) => Promise<void>;
  resetMonth: (monthKey: string) => Promise<void>;
}

export const whiteDaysChecklistStore = createStore<WhiteDaysChecklistState>((set, get) => ({
  done: {},
  isReady: false,

  async load() {
    const rows = await collection.getAll();
    set({
      done: Object.fromEntries(rows.map((row) => [whiteDaysCheckKey(row.id, row.monthKey), true])),
      isReady: true,
    });
    // Rows synced from a device on the previous release → fold into the fasting log.
    const added = await migrateLegacyWhiteDaysChecklist();
    if (added > 0 && voluntaryFastingStore.getState().isReady) {
      await voluntaryFastingStore.getState().load();
    }
  },

  async toggle(itemId, monthKey) {
    const key = whiteDaysCheckKey(itemId, monthKey);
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
          monthKey,
          completedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      set((s) => ({ done: withKey(s.done, key, wasDone) }));
      throw error;
    }
  },

  async resetMonth(monthKey) {
    const suffix = `::${monthKey}`;
    set((s) => ({
      done: Object.fromEntries(Object.entries(s.done).filter(([key]) => !key.endsWith(suffix))),
    }));
    const stored = await collection.getAll();
    if (!stored.some((row) => row.monthKey === monthKey)) return;
    await collection.mutate((map) => {
      for (const [key, row] of Object.entries(map)) {
        if (row.monthKey === monthKey) delete map[key];
      }
    });
  },
}));

export function useEnsureWhiteDaysChecklistLoaded(): void {
  useEffect(() => {
    if (!whiteDaysChecklistStore.getState().isReady) {
      void whiteDaysChecklistStore.getState().load();
    }
  }, []);
}

export function useWhiteDaysChecklist(): Record<string, boolean> {
  return useStore(whiteDaysChecklistStore, (s) => s.done);
}

export function useWhiteDaysChecklistForMonth(monthKey: string): Record<string, boolean> {
  const done = useWhiteDaysChecklist();
  const forMonth: Record<string, boolean> = {};
  const suffix = `::${monthKey}`;
  for (const [key, value] of Object.entries(done)) {
    if (value && key.endsWith(suffix)) {
      const itemId = key.slice(0, -suffix.length);
      forMonth[itemId] = true;
    }
  }
  return forMonth;
}

const whiteDaysChecklistActions = {
  load: () => whiteDaysChecklistStore.getState().load(),
  toggle: (itemId: string, monthKey: string) =>
    whiteDaysChecklistStore.getState().toggle(itemId, monthKey),
  resetMonth: (monthKey: string) => whiteDaysChecklistStore.getState().resetMonth(monthKey),
} as const;

export function useWhiteDaysChecklistActions() {
  return whiteDaysChecklistActions;
}
