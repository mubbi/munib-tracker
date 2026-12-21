import { normalizeDeliveryError } from "./delivery-health";

/**
 * Pure helpers for the per-user diagnostics card on `/users/[id]`: synced data
 * by entity (counts only — `data` is never read; `vault_*` is end-to-end
 * encrypted), native-surface registrations and the latest delivery failure.
 * The query lives in `getUserDiagnostics` (`lib/queries/users.ts`).
 */

export type SyncEntityRow = {
  entity: string;
  live: number;
  deleted: number;
  lastServerUpdateAt: Date | null;
};

export type SyncEntityGroup = "data" | "settings" | "vault";

const SETTINGS_ENTITIES = new Set([
  "preferences",
  "location",
  "tours_seen",
  "quran_prefs",
  "hadith_prefs",
  "quran_companion_prefs",
]);

/** Which bucket an entity belongs to in the card (the reset marker is shown separately). */
export function syncEntityGroup(entity: string): SyncEntityGroup {
  if (entity.startsWith("vault_")) return "vault";
  if (SETTINGS_ENTITIES.has(entity)) return "settings";
  return "data";
}

export const SYNC_GROUP_LABELS: Record<SyncEntityGroup, string> = {
  data: "Feature data",
  settings: "Settings",
  vault: "Vault (encrypted)",
};

export type SyncSummary = {
  liveRecords: number;
  deletedRecords: number;
  entities: number;
  lastServerUpdateAt: Date | null;
  rows: (SyncEntityRow & { group: SyncEntityGroup })[];
};

/** Totals plus rows (reset marker excluded), most recently synced first. */
export function summarizeSync(rows: readonly SyncEntityRow[]): SyncSummary {
  const visible = rows.filter((r) => r.entity !== "data_reset");
  let last: Date | null = null;
  for (const r of visible) {
    if (r.lastServerUpdateAt && (!last || r.lastServerUpdateAt > last)) last = r.lastServerUpdateAt;
  }
  return {
    liveRecords: visible.reduce((n, r) => n + r.live, 0),
    deletedRecords: visible.reduce((n, r) => n + r.deleted, 0),
    entities: visible.length,
    lastServerUpdateAt: last,
    rows: visible
      .map((r) => ({ ...r, group: syncEntityGroup(r.entity) }))
      .sort(
        (a, b) =>
          (b.lastServerUpdateAt?.getTime() ?? 0) - (a.lastServerUpdateAt?.getTime() ?? 0) ||
          a.entity.localeCompare(b.entity),
      ),
  };
}

/**
 * Provider error text for display: anything in brackets (Expo puts the push
 * token there) is dropped, then ids / numbers are folded like the Push
 * delivery module, and the result is truncated.
 */
export function redactDeliveryError(message: string | null | undefined): string | null {
  if (!message) return null;
  return normalizeDeliveryError(message.replace(/\[[^\]]*\]/g, "[…]"));
}
