import type { SyncRecordDto } from "@munib-tracker/api-client";
import type {
  PrayerLog,
  QazaCounter,
  QazaRozaCounter,
  UserPreferences,
  ZikrProgress,
} from "@munib-tracker/shared/types";
import {
  stripPrivatePrayerLogFields,
  stripPrivatePreferenceFields,
} from "@munib-tracker/shared/validators/private-sync";
import { type ItemTimes, isEmptyTimes } from "@/db/item-tombstones";
import { prayerLogKey, zikrProgressKey } from "@/db/keys";
import type { HadithBookmark } from "@/db/repositories/hadith-repository";
import type { QuranBookmark, QuranLastRead } from "@/db/repositories/quran-repository";
import type { Tombstone } from "@/db/repositories/tombstone-repository";
import type { FavoritesBlob } from "@/stores/create-favorites-store";
import type { CustomTasbeehBlob } from "@/stores/custom-tasbeeh-store";
import { stripDevicePreferenceFields } from "@/stores/device-preferences-store";

/**
 * Entities synced through the typed (per-record) path below and applied by the
 * `switch` in `sync-engine.ts`. Everything else goes through `blob-sync.ts`.
 * `sync-entities-parity.test.ts` checks this list + `BLOB_ENTITIES` against the
 * API's `SYNC_ENTITIES` whitelist.
 */
export const TYPED_SYNC_ENTITIES = [
  "prayer_logs",
  "zikr_progress",
  "qaza_entries",
  "preferences",
  "favorites",
  "dua_favorites",
  "durood_favorites",
  "name_favorites",
  "quran_bookmarks",
  "quran_last_read",
  "hadith_bookmarks",
  "custom_tasbeeh",
] as const satisfies readonly SyncRecordDto["entity"][];

export interface LocalSnapshot {
  nowIso: string;
  prayerLogs: PrayerLog[];
  zikrProgress: ZikrProgress[];
  qazaCounters: QazaCounter[];
  roza: QazaRozaCounter;
  preferences: UserPreferences;
  /** Pending local deletions to emit as `deletedAt` records. */
  tombstones: Tombstone[];
  // Blob entities synced as a single last-write-wins record each.
  duaFavorites: FavoritesBlob;
  duroodFavorites: FavoritesBlob;
  nameFavorites: FavoritesBlob;
  quranBookmarks: QuranBookmark[];
  quranBookmarksUpdatedAt?: string;
  /** Per-bookmark removal markers (sent as the record's `removed`). */
  quranBookmarksRemoved?: ItemTimes;
  quranLastRead: QuranLastRead | null;
  hadithBookmarks: HadithBookmark[];
  hadithBookmarksUpdatedAt?: string;
  hadithBookmarksRemoved?: ItemTimes;
  customTasbeeh: CustomTasbeehBlob;
}

/**
 * The `preferences` record payload: device-only fields (B4) and the D46
 * private fields (the active excused period, which syncs only through the
 * vault) are left out. Shared by the full sync and the debounced prefs push.
 */
export function syncedPreferencesData(prefs: UserPreferences): Record<string, unknown> {
  return stripPrivatePreferenceFields(stripDevicePreferenceFields(prefs));
}

/** Reconstructs the minimal payload a tombstone needs from its record id. */
function tombstoneData(tombstone: Tombstone): Record<string, unknown> {
  if (tombstone.entity === "prayer_logs") {
    const [prayerId, date] = tombstone.id.split("::");
    return { prayerId, date };
  }
  return {};
}

/**
 * Pristine defaults (never edited on this device) must not be pushed: stamping
 * them with `nowIso` would last-write-wins overwrite real cloud data when a
 * fresh guest signs into an existing account. Matches blob-sync's skip rule.
 */
function isUntouchedQaza(c: { remaining: number; completed: number; updatedAt?: string }): boolean {
  return c.updatedAt == null && c.remaining === 0 && c.completed === 0;
}

function isUntouchedRoza(r: QazaRozaCounter): boolean {
  return r.updatedAt == null && r.remaining === 0 && r.completed === 0 && r.estimatedMissed == null;
}

function isUntouchedFavoritesBlob(blob: FavoritesBlob): boolean {
  return blob.updatedAt == null && blob.order.length === 0 && isEmptyTimes(blob.removed);
}

/**
 * A favorites record value: the list plus its per-item add / removal times
 * (`db/item-tombstones.ts`). Builds that predate them read `order` only.
 */
function favoritesData(blob: FavoritesBlob): Record<string, unknown> {
  return {
    order: blob.order,
    ...(isEmptyTimes(blob.added) ? {} : { added: blob.added }),
    ...(isEmptyTimes(blob.removed) ? {} : { removed: blob.removed }),
  };
}

/** A bookmarks record value: the list plus its removal markers. */
function bookmarksData(
  bookmarks: readonly unknown[],
  removed?: ItemTimes,
): Record<string, unknown> {
  return { bookmarks, ...(isEmptyTimes(removed) ? {} : { removed }) };
}

/**
 * Maps the local database into the flat record list the sync API expects. Each
 * record carries the entity's real `updatedAt` (not "now") so the server's
 * last-write-wins comparison reflects the true edit time; deletions are emitted
 * as records with `deletedAt` set so they propagate instead of resurrecting.
 */
export function buildSyncRecords(snapshot: LocalSnapshot): SyncRecordDto[] {
  const records: SyncRecordDto[] = [];

  for (const log of snapshot.prayerLogs) {
    records.push({
      entity: "prayer_logs",
      id: prayerLogKey(log.prayerId, log.date),
      // D46: the per-day excused reason syncs only through the vault.
      data: stripPrivatePrayerLogFields({ ...log }),
      updatedAt: log.updatedAt,
    });
  }

  for (const entry of snapshot.zikrProgress) {
    records.push({
      entity: "zikr_progress",
      id: zikrProgressKey(entry.zikrId, entry.date, entry.prayerId),
      data: { ...entry },
      updatedAt: entry.updatedAt ?? snapshot.nowIso,
    });
  }

  for (const counter of snapshot.qazaCounters) {
    if (isUntouchedQaza(counter)) continue;
    records.push({
      entity: "qaza_entries",
      id: counter.prayerId,
      // D78: the numbers are derived from the op log (`qaza_ops`, which is what
      // merges). They are still sent for builds without the log; `ops: 1` tells
      // a current build to ignore them.
      data: { ...counter, ops: 1 },
      updatedAt: counter.updatedAt ?? snapshot.nowIso,
    });
  }
  if (!isUntouchedRoza(snapshot.roza)) {
    records.push({
      entity: "qaza_entries",
      id: "roza",
      data: { ...snapshot.roza, ops: 1 },
      updatedAt: snapshot.roza.updatedAt ?? snapshot.nowIso,
    });
  }

  // PreferencesRepository.update always stamps updatedAt; omit never-edited defaults.
  if (snapshot.preferences.updatedAt != null) {
    records.push({
      entity: "preferences",
      id: "preferences",
      // B4: device preferences (haptics, cache toggles, volume…) never sync.
      data: syncedPreferencesData(snapshot.preferences),
      updatedAt: snapshot.preferences.updatedAt,
    });
  }

  const hasZikrFavorites =
    snapshot.preferences.favoriteZikrIds.length > 0 ||
    snapshot.preferences.favoriteZikrOrder.length > 0;
  if (snapshot.preferences.favoritesUpdatedAt != null || hasZikrFavorites) {
    records.push({
      entity: "favorites",
      id: "favorites",
      data: {
        ids: snapshot.preferences.favoriteZikrIds,
        order: snapshot.preferences.favoriteZikrOrder,
      },
      updatedAt: snapshot.preferences.favoritesUpdatedAt ?? snapshot.nowIso,
    });
  }

  if (!isUntouchedFavoritesBlob(snapshot.duaFavorites)) {
    records.push({
      entity: "dua_favorites",
      id: "dua_favorites",
      data: favoritesData(snapshot.duaFavorites),
      updatedAt: snapshot.duaFavorites.updatedAt ?? snapshot.nowIso,
    });
  }

  if (!isUntouchedFavoritesBlob(snapshot.duroodFavorites)) {
    records.push({
      entity: "durood_favorites",
      id: "durood_favorites",
      data: favoritesData(snapshot.duroodFavorites),
      updatedAt: snapshot.duroodFavorites.updatedAt ?? snapshot.nowIso,
    });
  }

  if (!isUntouchedFavoritesBlob(snapshot.nameFavorites)) {
    records.push({
      entity: "name_favorites",
      id: "name_favorites",
      data: favoritesData(snapshot.nameFavorites),
      updatedAt: snapshot.nameFavorites.updatedAt ?? snapshot.nowIso,
    });
  }

  if (snapshot.quranBookmarksUpdatedAt != null || snapshot.quranBookmarks.length > 0) {
    records.push({
      entity: "quran_bookmarks",
      id: "quran_bookmarks",
      data: bookmarksData(snapshot.quranBookmarks, snapshot.quranBookmarksRemoved),
      updatedAt: snapshot.quranBookmarksUpdatedAt ?? snapshot.nowIso,
    });
  }

  if (snapshot.quranLastRead) {
    records.push({
      entity: "quran_last_read",
      id: "quran_last_read",
      data: { ...snapshot.quranLastRead },
      updatedAt: snapshot.quranLastRead.updatedAt ?? snapshot.nowIso,
    });
  }

  if (snapshot.hadithBookmarksUpdatedAt != null || snapshot.hadithBookmarks.length > 0) {
    records.push({
      entity: "hadith_bookmarks",
      id: "hadith_bookmarks",
      data: bookmarksData(snapshot.hadithBookmarks, snapshot.hadithBookmarksRemoved),
      updatedAt: snapshot.hadithBookmarksUpdatedAt ?? snapshot.nowIso,
    });
  }

  if (snapshot.customTasbeeh.updatedAt != null || snapshot.customTasbeeh.items.length > 0) {
    records.push({
      entity: "custom_tasbeeh",
      id: "custom_tasbeeh",
      data: { items: snapshot.customTasbeeh.items },
      updatedAt: snapshot.customTasbeeh.updatedAt ?? snapshot.nowIso,
    });
  }

  for (const tombstone of snapshot.tombstones) {
    records.push({
      entity: tombstone.entity as SyncRecordDto["entity"],
      id: tombstone.id,
      data: tombstoneData(tombstone),
      updatedAt: tombstone.deletedAt,
      deletedAt: tombstone.deletedAt,
    });
  }

  return records;
}
