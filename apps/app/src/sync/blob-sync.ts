import type { SyncRecordDto } from "@munib-tracker/api-client";
import {
  isValidQuranNotesPayload,
  mergeCoachHistory,
  mergeQuranNotesCapped,
  mergeUmrahSessions,
  mergeVoluntaryFasting,
} from "@munib-tracker/shared/utils";

import { coarsenCoordinate, coarsenLocation } from "@munib-tracker/shared/validators/private-sync";

import { DB_KEYS } from "@/db/keys";
import { QazaRepository } from "@/db/repositories/qaza-repository";
import {
  localWriteCount,
  readJSON,
  readJSONStrict,
  setWriteRebase,
  withKeyLock,
  writeJSON,
} from "@/db/store";
import { mergeDhulHijjah } from "@/lib/dhul-hijjah";
import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import { DEFAULT_CALCULATION_METHOD, DEFAULT_MADHAB } from "@/lib/prayer-times";
import { mergeMemorization, mergeSessions } from "@/lib/quran-companion/merge";
import { isPristineCompanionPrefs } from "@/lib/quran-companion/prefs";
import { mergeQuranReadingLog } from "@/lib/quran-reading-log";
import { mergeSunnahHabits } from "@/lib/sunnah-habits";
import { mergeTajweedCoaching } from "@/lib/tajweed-coaching/progress";
import { VAULT_BLOB_ENTITIES } from "@/lib/vault/vault-sync";
import { aqeedahProgressStore } from "@/stores/aqeedah-progress-store";
import { battlesProgressStore } from "@/stores/battles-progress-store";
import { coachHistoryStore } from "@/stores/coach-history-store";
import { customAdhkarStore } from "@/stores/custom-adhkar-store";
import { dhulHijjahStore } from "@/stores/dhul-hijjah-store";
import { fastingStore } from "@/stores/fasting-store";
import { fridayChecklistStore } from "@/stores/friday-checklist-store";
import { hadithStore } from "@/stores/hadith-store";
import { hajjChecklistStore } from "@/stores/hajj-checklist-store";
import { hifzStore } from "@/stores/hifz-store";
import { homeMasjidTimesStore } from "@/stores/home-masjid-times-store";
import { jahannamIntentionsStore } from "@/stores/jahannam-intentions-store";
import { jannahIntentionsStore } from "@/stores/jannah-intentions-store";
import { khatmStore } from "@/stores/khatm-store";
import { lastDayProgressStore } from "@/stores/last-day-progress-store";
import { learnDuaProgressStore } from "@/stores/learn-dua-progress-store";
import { locationStore } from "@/stores/location-store";
import { prophetsProgressStore } from "@/stores/prophets-progress-store";
import { quranCompanionPrefsStore } from "@/stores/quran-companion-prefs-store";
import { quranGuideProgressStore } from "@/stores/quran-guide-progress-store";
import { quranMemorizationStore } from "@/stores/quran-memorization-store";
import { quranNotesStore } from "@/stores/quran-notes-store";
import { quranPracticeStore } from "@/stores/quran-practice-store";
import { quranReadingLogStore } from "@/stores/quran-reading-log-store";
import { quranStore } from "@/stores/quran-store";
import { sadaqahStore } from "@/stores/sadaqah-store";
import { salahGuideProgressStore } from "@/stores/salah-guide-progress-store";
import { sunnahHabitsStore } from "@/stores/sunnah-habits-store";
import { taharahProgressStore } from "@/stores/taharah-progress-store";
import { tajweedCoachingStore } from "@/stores/tajweed-coaching-store";
import { toursStore } from "@/stores/tours-store";
import { trackerStore } from "@/stores/tracker-store";
import { umrahChecklistStore } from "@/stores/umrah-checklist-store";
import { umrahSessionStore } from "@/stores/umrah-session-store";
import { voluntaryFastingStore } from "@/stores/voluntary-fasting-store";
import { zikrListsStore } from "@/stores/zikr-lists-store";
import {
  clearBlobHold,
  type HeldMerge,
  heldMerge,
  isHeldMerge,
  readBlobHold,
  setBlobHold,
} from "@/sync/blob-hold";
import {
  fingerprint,
  type ItemDepth,
  type ItemState,
  mergeItems,
  parseItemMeta,
  rebaseValue,
  refreshItemState,
  stableStringify,
  toItemMeta,
} from "@/sync/blob-items";
import { isEmptyQazaOpLog, mergeQazaOpLogs } from "@/sync/qaza-ops";

/**
 * Generic cloud sync for the many small "blob" userData entities that carry no
 * per-record `updatedAt` of their own — Ramadan fasting, khatm/hifz plans, the
 * personal adhkar/hajj collections, every Learn section's progress, the
 * qaza schedule, and so on. Rather than retrofit a hand-written record + apply
 * path (and a bumped watermark on every mutation) into ~20 stores, change and
 * deletion detection is centralised here:
 *
 *  - Each entity syncs as a single last-write-wins blob record `{ value }`.
 *  - A device-local map (`DB_KEYS.blobSyncState`) remembers, per entity, a
 *    content hash and the timestamp that content was last established (locally or
 *    pulled). At push time we recompute the hash: unchanged → reuse the stored
 *    timestamp (so the delta-push filter skips it); changed → stamp "now" and
 *    push. A cleared list is just another content change, so deletions propagate
 *    without tombstones. An entity that was never touched (empty value AND no
 *    tracker row) is skipped so a fresh device can't clobber another with an
 *    empty blob.
 *
 * The already-timestamped entities (prayer logs, preferences, bookmarks, …) keep
 * their bespoke paths in `records.ts` / `sync-engine.ts`; this module is purely
 * additive.
 */

interface BlobEntity {
  /** Sync entity name — also the record id (one row per entity). */
  entity: string;
  /** AsyncStorage key holding the raw persisted value. */
  storageKey: string;
  /** Refreshes the in-memory store after a pulled blob is applied (no-op if the store isn't live). */
  reload: () => Promise<void>;
  /**
   * Optional: treat a non-empty default seed as "untouched" so a fresh device
   * doesn't push defaults and clobber real data on another device.
   */
  isPristine?: (value: unknown) => boolean;
  /**
   * Optional entity-specific merge, used instead of the generic union rule when
   * the generic `{ ...remote, ...local }` cannot converge (per-key records edited
   * on two devices) or cannot propagate a delete (a cleared history). Pure.
   */
  merge?: (local: unknown, remote: unknown) => unknown | Promise<unknown>;
  /**
   * Optional: whether this entity may sync right now (vault: only after the
   * user opts in). A closed gate skips the push, and a pulled value is handed
   * to `stash` instead of being applied (the pull cursor moves on regardless).
   */
  gate?: () => Promise<boolean>;
  /**
   * Parks a pulled value: one the gate refused, or one the merge held back
   * (`HeldMerge`). Without it, held values go to the generic `blob-hold` store.
   */
  stash?: (value: unknown, updatedAt: string) => Promise<void>;
  /**
   * Custom hold check for entities that park through `stash`. It retries the
   * parked value and resolves `true` while pushes must still pause. Without
   * it, the generic `blob-hold` retry runs.
   */
  pushPaused?: () => Promise<boolean>;
  /** Custom release of a parked value no newer than `upTo`, after a newer remote merged cleanly. */
  releaseHold?: (upTo: string) => Promise<void>;
  /**
   * Optional client copy of the server's payload check. A value that fails it
   * is skipped (and reported by `getSkippedBlobEntities`) instead of being
   * pushed, because the server would refuse it (H2).
   */
  validatePush?: (value: unknown) => boolean;
  /**
   * Optional: the form of the value that is pushed (and fingerprinted) when it
   * differs from what is stored locally — D46 location: coordinates rounded to
   * ~1 km, while the device keeps its exact fix.
   */
  toPushValue?: (value: unknown) => unknown;
  /**
   * Optional: how a pulled LWW value is stored, given the local one — D46
   * location: the device's exact coordinates are kept when the pulled (rounded)
   * copy points at the same ~1 km cell.
   */
  fromRemote?: (local: unknown, remote: unknown) => unknown;
}

/** Reloads a store's persisted state only if it has already been loaded once. */
function reloadIfReady(store: {
  getState: () => { isReady: boolean; load: () => Promise<void> };
}): () => Promise<void> {
  return () => (store.getState().isReady ? store.getState().load() : Promise.resolve());
}

/** Qaza schedule/daily-progress live in the tracker store; refresh recomputes them. */
function refreshTracker(): Promise<void> {
  return trackerStore.getState().isReady ? trackerStore.getState().refresh() : Promise.resolve();
}

/** Apply a synced location without triggering a GPS refresh that would overwrite it. */
function reloadLocationFromDisk(): Promise<void> {
  if (!locationStore.getState().isReady) return Promise.resolve();
  return readJSON<StoredLocation | null>(DB_KEYS.location, null).then((stored) => {
    if (!stored) return;
    locationStore.setState({ location: { ...DEFAULT_LOCATION, ...stored }, status: "ready" });
  });
}

const noop = (): Promise<void> => Promise.resolve();

/** Seeded Makkah + default calc settings — not yet a real user choice. */
function isPristineLocation(value: unknown): boolean {
  if (value == null || typeof value !== "object") return true;
  const loc = value as Partial<StoredLocation>;
  const adjustments = loc.prayerAdjustments;
  const hasAdjustments =
    adjustments != null && typeof adjustments === "object" && Object.keys(adjustments).length > 0;
  return (
    (loc.source ?? "default") === "default" &&
    (loc.method ?? DEFAULT_CALCULATION_METHOD) === DEFAULT_CALCULATION_METHOD &&
    (loc.madhab ?? DEFAULT_MADHAB) === DEFAULT_MADHAB &&
    loc.highLatitudeRule == null &&
    loc.polarMethod == null &&
    !hasAdjustments
  );
}

/**
 * D46 pull side of the location coarsening: when the pulled (rounded) location
 * is the same ~1 km cell as this device's exact one, the exact coordinates are
 * kept and everything else (label, method, offsets…) is taken from the pull.
 * A different place replaces the location, rounded coordinates and all.
 */
export function keepExactCoordinates(local: unknown, remote: unknown): unknown {
  if (remote == null || typeof remote !== "object") return remote;
  if (local == null || typeof local !== "object") return remote;
  const exact = local as Partial<StoredLocation>;
  const pulled = remote as Partial<StoredLocation>;
  const sameCell =
    coarsenCoordinate(exact.latitude) === pulled.latitude &&
    coarsenCoordinate(exact.longitude) === pulled.longitude;
  return sameCell ? { ...pulled, latitude: exact.latitude, longitude: exact.longitude } : remote;
}

/**
 * The blob-synced entities. Deliberately excluded: `continue_activity` (device
 * session UX) and `achievements` (derived from already-synced stats — recomputed
 * per device).
 */
export const BLOB_ENTITIES: BlobEntity[] = [
  { entity: "fasting", storageKey: DB_KEYS.fasting, reload: reloadIfReady(fastingStore) },
  { entity: "khatm", storageKey: DB_KEYS.khatm, reload: reloadIfReady(khatmStore) },
  { entity: "hifz", storageKey: DB_KEYS.hifz, reload: reloadIfReady(hifzStore) },
  {
    entity: "custom_adhkar",
    storageKey: DB_KEYS.customAdhkar,
    reload: reloadIfReady(customAdhkarStore),
  },
  {
    entity: "zikr_lists",
    storageKey: DB_KEYS.zikrLists,
    reload: reloadIfReady(zikrListsStore),
  },
  // Retired (the API ignores them, see RETIRED_SYNC_ENTITIES in sync.dto.ts):
  // `khushu_journal` (D46, syncs only as `vault_khushu`), `white_days_checklist`
  // (NF-3.2, folded into `voluntary_fasting`) and `reading_text_visibility`
  // (D13, now `preferences.readingDisplay`). Their local keys stay device-only.
  {
    entity: "hajj_checklist",
    storageKey: DB_KEYS.hajjChecklist,
    reload: reloadIfReady(hajjChecklistStore),
  },
  {
    entity: "umrah_checklist",
    storageKey: DB_KEYS.umrahChecklist,
    reload: reloadIfReady(umrahChecklistStore),
  },
  {
    entity: "friday_checklist",
    storageKey: DB_KEYS.fridayChecklist,
    reload: reloadIfReady(fridayChecklistStore),
  },
  // NF-3.11 private iqamah times per masjid — plain LWW (not union) so deletions propagate.
  {
    entity: "home_masjid_times",
    storageKey: DB_KEYS.homeMasjidTimes,
    reload: reloadIfReady(homeMasjidTimesStore),
  },
  // NF-3.5 / NF-3.3: nested maps need their own merges (max per check, union per year).
  {
    entity: "sunnah_habits",
    storageKey: DB_KEYS.sunnahHabits,
    reload: reloadIfReady(sunnahHabitsStore),
    merge: mergeSunnahHabits,
  },
  {
    entity: "dhul_hijjah",
    storageKey: DB_KEYS.dhulHijjah,
    reload: reloadIfReady(dhulHijjahStore),
    merge: mergeDhulHijjah,
  },
  {
    entity: "jannah_intentions",
    storageKey: DB_KEYS.jannahIntentions,
    reload: reloadIfReady(jannahIntentionsStore),
  },
  {
    entity: "jahannam_intentions",
    storageKey: DB_KEYS.jahannamIntentions,
    reload: reloadIfReady(jahannamIntentionsStore),
  },
  {
    entity: "salah_guide_progress",
    storageKey: DB_KEYS.salahGuideProgress,
    reload: reloadIfReady(salahGuideProgressStore),
  },
  {
    entity: "battles_progress",
    storageKey: DB_KEYS.battlesProgress,
    reload: reloadIfReady(battlesProgressStore),
  },
  {
    entity: "quran_guide_progress",
    storageKey: DB_KEYS.quranGuideProgress,
    reload: reloadIfReady(quranGuideProgressStore),
  },
  {
    entity: "taharah_progress",
    storageKey: DB_KEYS.taharahProgress,
    reload: reloadIfReady(taharahProgressStore),
  },
  {
    entity: "prophets_progress",
    storageKey: DB_KEYS.prophetsProgress,
    reload: reloadIfReady(prophetsProgressStore),
  },
  {
    entity: "aqeedah_progress",
    storageKey: DB_KEYS.aqeedahProgress,
    reload: reloadIfReady(aqeedahProgressStore),
  },
  {
    entity: "last_day_progress",
    storageKey: DB_KEYS.lastDayProgress,
    reload: reloadIfReady(lastDayProgressStore),
  },
  {
    entity: "learn_dua_progress",
    storageKey: DB_KEYS.learnDuaProgress,
    reload: reloadIfReady(learnDuaProgressStore),
  },
  // Qur'an prefs are held in the quran store; reading progress is read on demand,
  // so there's nothing in memory to refresh for it.
  { entity: "quran_prefs", storageKey: DB_KEYS.quranPrefs, reload: reloadIfReady(quranStore) },
  { entity: "hadith_prefs", storageKey: DB_KEYS.hadithPrefs, reload: reloadIfReady(hadithStore) },
  { entity: "quran_reading_progress", storageKey: DB_KEYS.quranReadingProgress, reload: noop },
  // D78: operation log of the Qaza + fasting-debt counters. Merged as a union of
  // operations; the counters are then re-derived from it on this device.
  {
    entity: "qaza_ops",
    storageKey: DB_KEYS.qazaOps,
    reload: () => QazaRepository.syncCountersFromLog().then(refreshTracker),
    merge: mergeQazaOpLogs,
    isPristine: isEmptyQazaOpLog,
  },
  { entity: "qaza_schedule", storageKey: DB_KEYS.qazaSchedule, reload: refreshTracker },
  { entity: "qaza_daily_progress", storageKey: DB_KEYS.qazaDailyProgress, reload: refreshTracker },
  // Legacy per-date plans — `getSchedule()` falls back to them, so they still
  // carry targets on old-data devices that never migrated to `qaza_schedule`.
  { entity: "qaza_daily_plans", storageKey: DB_KEYS.qazaDailyPlans, reload: refreshTracker },
  {
    entity: "location",
    storageKey: DB_KEYS.location,
    reload: reloadLocationFromDisk,
    isPristine: isPristineLocation,
    // D46: the server only ever sees coordinates rounded to ~1 km.
    toPushValue: coarsenLocation,
    fromRemote: keepExactCoordinates,
  },
  {
    entity: "zakat_calculator",
    storageKey: DB_KEYS.zakatCalculator,
    reload: noop,
  },
  {
    entity: "fidyah_calculator",
    storageKey: DB_KEYS.fidyahCalculator,
    reload: noop,
  },
  {
    entity: "sadaqah_goals",
    storageKey: DB_KEYS.sadaqahGoals,
    reload: reloadIfReady(sadaqahStore),
  },
  {
    entity: "tours_seen",
    storageKey: DB_KEYS.toursSeen,
    reload: reloadIfReady(toursStore),
  },
  // Qur'an practice (§10). Prefs are whole-value LWW guarded by `isPristine`;
  // memorization and history use their own merges (decision D7).
  {
    entity: "quran_companion_prefs",
    storageKey: DB_KEYS.quranCompanionPrefs,
    reload: reloadIfReady(quranCompanionPrefsStore),
    isPristine: isPristineCompanionPrefs,
  },
  {
    entity: "quran_practice_sessions",
    storageKey: DB_KEYS.quranPracticeSessions,
    reload: reloadIfReady(quranPracticeStore),
    merge: mergeSessions,
  },
  {
    entity: "quran_memorization",
    storageKey: DB_KEYS.quranMemorization,
    reload: reloadIfReady(quranMemorizationStore),
    merge: mergeMemorization,
  },
  // NF-3.15 tajweed coaching: per-head LWW on `lastAt`, newer plan wins.
  {
    entity: "tajweed_coaching",
    storageKey: DB_KEYS.tajweedCoaching,
    reload: reloadIfReady(tajweedCoachingStore),
    merge: mergeTajweedCoaching,
  },
  // NF-3.21 personal ayah notes (D15 — normal sync, not the vault): per-note LWW
  // on `updatedAt`, tombstones win over older edits, tombstone GC after 90 days.
  // H2: the merge enforces the 1 MB server cap. A union that won't fit keeps
  // every local note, parks the remote and pauses pushes ("notes full" in the UI).
  {
    entity: "quran_notes",
    storageKey: DB_KEYS.quranNotes,
    reload: reloadIfReady(quranNotesStore),
    merge: (local: unknown, remote: unknown) => {
      const result = mergeQuranNotesCapped(local, remote);
      return result.pending > 0
        ? heldMerge(result.value, "overflow", result.pending)
        : result.value;
    },
    validatePush: (value: unknown) => isValidQuranNotesPayload({ value }),
  },
  // NF-3.2 voluntary fasting: per-date LWW on `updatedAt`; tombstones carry removals.
  {
    entity: "voluntary_fasting",
    storageKey: DB_KEYS.voluntaryFasting,
    reload: reloadIfReady(voluntaryFastingStore),
    merge: mergeVoluntaryFasting,
  },
  // NF-3.14 coach history: shown ids + goals union, dismiss/snooze LWW on `updatedAt`.
  {
    entity: "coach_history",
    storageKey: DB_KEYS.coachHistory,
    reload: reloadIfReady(coachHistoryStore),
    merge: mergeCoachHistory,
  },
  // D40 daily Qur'an reading log: union of dates, per-field max on a shared date.
  {
    entity: "quran_reading_log",
    storageKey: DB_KEYS.quranReadingLog,
    reload: reloadIfReady(quranReadingLogStore),
    merge: mergeQuranReadingLog,
  },
  // NF-3.4 Umrah mode: per-session LWW on `updatedAt`; tombstones carry removals.
  {
    entity: "umrah_sessions",
    storageKey: DB_KEYS.umrahSessions,
    reload: reloadIfReady(umrahSessionStore),
    merge: mergeUmrahSessions,
  },
  // E2E-encrypted vault (plan §4.2, D2): keyring + one envelope per document.
  // Gated on the user's opt-in; merges decrypt → domain merge → re-encrypt.
  ...VAULT_BLOB_ENTITIES,
];

const BLOB_BY_ENTITY = new Map(BLOB_ENTITIES.map((e) => [e.entity, e]));

/** True when `entity` is synced through this generic blob path. */
export function isBlobEntity(entity: string): boolean {
  return BLOB_BY_ENTITY.has(entity);
}

/**
 * Per-entity content fingerprint + the timestamp that content was last
 * established. Item-merged entities also keep when each item last changed.
 */
type BlobSyncState = Record<string, { hash: string; updatedAt: string; items?: ItemState }>;

/**
 * Merged values sync has written that a store has not reloaded yet, with the
 * value from before the merge (`base`, what such a store still holds). Until
 * the reload, a store saving its copy would erase the merged data, so its write
 * is rebased onto `theirs` instead (MOB-Q-7, see `setWriteRebase`).
 */
const pendingRebases = new Map<string, { base: unknown; theirs: unknown; writes: number }>();

/**
 * Stores a value merged by sync under `e.storageKey`. Call it in the same tick
 * as the {@link localWriteCount} check, so no local write can land in between.
 */
function writeFromSync(e: BlobEntity, base: unknown, value: unknown): Promise<void> {
  // Vault values are ciphertext envelopes: nothing in them can be merged by key.
  if (!e.gate) {
    const pending = pendingRebases.get(e.storageKey);
    if (pending) {
      pending.theirs = value;
      pending.writes += 1;
    } else {
      const entry = { base, theirs: value, writes: 1 };
      pendingRebases.set(e.storageKey, entry);
      setWriteRebase(e.storageKey, (mine) => {
        entry.theirs = rebaseValue(entry.base, mine, entry.theirs);
        return entry.theirs;
      });
    }
  }
  return writeJSON(e.storageKey, value, { fromSync: true });
}

/**
 * Reloads `e`'s store from disk, then lets it write normally again. Repeated
 * when sync or the store wrote the key while the reload was reading it, since
 * the store would then hold the older value.
 */
async function reloadEntity(e: BlobEntity): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const pending = pendingRebases.get(e.storageKey);
    const syncWrites = pending?.writes;
    const localWrites = localWriteCount(e.storageKey);
    await e.reload();
    const settled =
      pendingRebases.get(e.storageKey) === pending &&
      pending?.writes === syncWrites &&
      localWriteCount(e.storageKey) === localWrites;
    if (settled) break;
  }
  pendingRebases.delete(e.storageKey);
  setWriteRebase(e.storageKey, null);
}

/** Jest-only: forget merges that no test reloaded. */
export function __resetBlobRebasesForTests(): void {
  for (const key of pendingRebases.keys()) setWriteRebase(key, null);
  pendingRebases.clear();
}

/** A value with no user content — the pristine/untouched state for every blob entity. */
function isEmptyBlob(value: unknown): boolean {
  if (value == null) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

function isUntouchedBlob(e: BlobEntity, value: unknown, tracked: unknown): boolean {
  if (tracked) return false;
  if (isEmptyBlob(value)) return true;
  return e.isPristine?.(value) === true;
}

/** Entities whose last push skipped an invalid value (H2). In memory, for the sync-status UI. */
const skippedEntities = new Set<string>();

/** Blob entities whose value failed the client copy of the server check on the last push. */
export function getSkippedBlobEntities(): string[] {
  return [...skippedEntities];
}

/**
 * Builds the push records for every blob entity, updating the local fingerprint
 * tracker in the same pass. Unchanged entities reuse their stored timestamp (so
 * the caller's delta filter skips them); changed ones are stamped `nowIso`.
 *
 * Held entities (a parked remote that didn't merge yet) are retried first and
 * skipped while still held. A value that would fail the server's payload check
 * is skipped on its own, so one bad blob can't fail the whole push.
 */
export async function buildBlobRecords(nowIso: string): Promise<SyncRecordDto[]> {
  return withKeyLock(DB_KEYS.blobSyncState, async () => {
    const state = await readJSON<BlobSyncState>(DB_KEYS.blobSyncState, {});
    const records: SyncRecordDto[] = [];
    let mutated = false;

    for (const e of BLOB_ENTITIES) {
      if (e.gate && !(await e.gate())) continue;
      if (await isPushPaused(e)) continue;
      const value = await readJSON<unknown>(e.storageKey, null);
      const tracked = state[e.entity];
      // Never meaningfully touched on this device — nothing to sync, and pushing
      // an empty/default blob could clobber real data on another device.
      if (isUntouchedBlob(e, value, tracked)) continue;
      if (e.validatePush && !e.validatePush(value)) {
        // Leave the tracker alone so the value is re-checked on the next push.
        skippedEntities.add(e.entity);
        continue;
      }
      skippedEntities.delete(e.entity);

      const pushValue = e.toPushValue ? e.toPushValue(value) : value;
      // Item-merged entities: note which items changed since the last look and
      // send those times along (`itemMeta`), so removals can be merged.
      const depth = ITEM_MERGE_DEPTH.get(e.entity);
      const items = depth
        ? refreshItemState(tracked?.items, value, depth, nowIso, tracked?.updatedAt ?? nowIso)
        : null;
      const data: Record<string, unknown> = items
        ? { value: pushValue, itemMeta: toItemMeta(items) }
        : { value: pushValue };
      const hash = fingerprint(items ? data : pushValue);
      let updatedAt: string;
      if (tracked && tracked.hash === hash) {
        updatedAt = tracked.updatedAt;
      } else {
        updatedAt = nowIso;
        state[e.entity] = items ? { hash, updatedAt, items } : { hash, updatedAt };
        mutated = true;
      }

      records.push({
        entity: e.entity as SyncRecordDto["entity"],
        id: e.entity,
        data,
        updatedAt,
      });
    }

    if (mutated) await writeJSON(DB_KEYS.blobSyncState, state);
    return records;
  });
}

/**
 * Applies a pulled (or conflict) blob record with last-write-wins on the tracked
 * timestamp. Returns `true` when the local value changed (so the caller can
 * refresh the store). Marking the applied content in the tracker with the remote
 * timestamp is what prevents a sync ping-pong.
 *
 * H1: the local read, the (possibly async) merge and the write all run inside
 * one `withKeyLock(storageKey)`. Store mutations take the same lock, so a local
 * edit is serialized before or after the merge and is never overwritten. A
 * writer that skips the lock is caught by re-reading before the write; the
 * merge then runs again on top of its value.
 *
 * A merge that can't take all of the remote (`HeldMerge`), or that throws,
 * keeps local, parks the remote and pauses the entity's pushes, so one bad
 * record can't stop the rest of the pull. Only a failed storage read of the
 * local value throws (`StorageReadError`): the sync then fails and retries
 * rather than overwrite data it could not read.
 */
export async function applyRemoteBlob(
  entity: string,
  data: Record<string, unknown>,
  updatedAt: string,
): Promise<boolean> {
  const e = BLOB_BY_ENTITY.get(entity);
  if (!e) return false;
  if (e.gate && !(await e.gate())) {
    await e.stash?.("value" in data ? data.value : null, updatedAt);
    return false;
  }

  return withKeyLock(DB_KEYS.blobSyncState, async () => {
    const state = await readJSON<BlobSyncState>(DB_KEYS.blobSyncState, {});
    const tracked = state[entity];
    const depth = ITEM_MERGE_DEPTH.get(entity);
    const unionMerge = depth !== undefined || !!e.merge;

    // Pure LWW blobs: keep local when it is the same age or newer.
    if (!unionMerge && tracked && updatedAt && tracked.updatedAt >= updatedAt) return false;

    const remoteValue = "value" in data ? data.value : null;
    const remoteMeta = depth ? parseItemMeta(data) : null;

    // For union-merge, advance watermark to the newer of local/remote.
    const nextUpdatedAt =
      unionMerge && tracked?.updatedAt && updatedAt
        ? tracked.updatedAt >= updatedAt
          ? tracked.updatedAt
          : updatedAt
        : updatedAt;

    const outcome = await withKeyLock(e.storageKey, async () => {
      for (let attempt = 0; ; attempt += 1) {
        const writesBefore = localWriteCount(e.storageKey);
        // Strict: a value storage failed to return is never merged as "empty"
        // and overwritten (the sync fails and retries instead).
        const localValue = await readJSONStrict<unknown>(e.storageKey, null);
        // Plain LWW: content that differs from what was last pushed / applied is
        // a local edit no push has carried yet (one made while this sync was
        // on the network). The next push stamps it "now", so it is the newer
        // write: keep it instead of letting the pull overwrite it.
        if (!unionMerge && tracked) {
          const localPush = e.toPushValue ? e.toPushValue(localValue) : localValue;
          if (fingerprint(localPush) !== tracked.hash) return { kind: "noop" as const };
        }
        let value: unknown = e.fromRemote ? e.fromRemote(localValue, remoteValue) : remoteValue;
        let held: HeldMerge | null = null;
        let items: ItemState | null = null;
        if (depth) {
          // Per-item merge: first note what changed locally since the last look.
          const nowIso = new Date().toISOString();
          items = refreshItemState(
            tracked?.items,
            localValue,
            depth,
            nowIso,
            tracked?.updatedAt ?? nowIso,
          );
          const merged =
            items &&
            mergeItems({
              local: localValue,
              state: items,
              remote: remoteValue,
              remoteMeta,
              remoteUpdatedAt: updatedAt,
              depth,
              nowIso,
            });
          value = merged ? merged.value : mergeUnion(localValue, remoteValue);
          items = merged ? merged.state : null;
        } else if (e.merge) {
          const merged = await runMerge(e, localValue, remoteValue);
          if (isHeldMerge(merged)) held = merged;
          value = isHeldMerge(merged) ? merged.value : merged;
        }
        // A local write landed since the read (a store saving without the key
        // lock): redo the merge on top of it. From this check to the write
        // below nothing is awaited, so no further write can slip in.
        if (attempt < 2 && localWriteCount(e.storageKey) !== writesBefore) continue;

        const changed = stableStringify(value) !== stableStringify(localValue);
        // Fingerprint what a push would send, so an echo of it is recognised.
        const pushValue = e.toPushValue ? e.toPushValue(value) : value;
        const hash = fingerprint(
          items ? { value: pushValue, itemMeta: toItemMeta(items) } : pushValue,
        );
        if (held) {
          if (changed) await writeFromSync(e, localValue, value);
          return { kind: "held" as const, changed, held };
        }
        // Identical content + watermark (e.g. server echo of our own push) — no-op.
        if (tracked?.hash === hash && tracked.updatedAt === nextUpdatedAt) {
          return { kind: "noop" as const };
        }
        if (changed) await writeFromSync(e, localValue, value);
        return { kind: "applied" as const, hash, items, changed };
      }
    });

    if (outcome.kind === "noop") return false;

    if (outcome.kind === "held") {
      // Track the server's fingerprint: once the hold clears, the merged value
      // differs from it and is pushed. Until then `isPushPaused` skips the
      // entity, so the server copy stays intact.
      state[entity] = { hash: fingerprint(remoteValue), updatedAt: nextUpdatedAt };
      await writeJSON(DB_KEYS.blobSyncState, state);
      await parkRemote(e, remoteValue, updatedAt, outcome.held);
      return outcome.changed;
    }

    // Merges: when the merged value differs from what the server holds, track
    // the server's fingerprint so the next push sends the merged value and both
    // devices converge after one round trip each.
    const hash = outcome.hash;
    let remoteHash = hash;
    if (outcome.items) {
      remoteHash = fingerprint(
        remoteMeta ? { value: remoteValue, itemMeta: remoteMeta } : { value: remoteValue },
      );
    } else if (e.merge) {
      remoteHash = fingerprint(remoteValue);
    }
    state[entity] = {
      hash: remoteHash,
      updatedAt: nextUpdatedAt,
      ...(outcome.items ? { items: outcome.items } : {}),
    };
    await writeJSON(DB_KEYS.blobSyncState, state);
    // A newer remote merged cleanly, so it supersedes any older parked one.
    if (e.merge) await releaseHold(e, updatedAt);
    // Plain LWW has always reported "applied"; a merge reports a real change.
    return unionMerge ? outcome.changed : true;
  });
}

/** Runs the entity's merge. A throw becomes a hold, so the pull keeps going (H2). */
async function runMerge(e: BlobEntity, local: unknown, remote: unknown): Promise<unknown> {
  try {
    return e.merge ? await e.merge(local, remote) : remote;
  } catch {
    return heldMerge(local, "error");
  }
}

async function parkRemote(
  e: BlobEntity,
  remoteValue: unknown,
  updatedAt: string,
  held: HeldMerge,
): Promise<void> {
  if (e.stash) {
    await e.stash(remoteValue, updatedAt);
    return;
  }
  await setBlobHold(e.entity, {
    value: remoteValue,
    updatedAt,
    reason: held.reason,
    pending: held.pending,
  });
}

async function releaseHold(e: BlobEntity, upTo: string): Promise<void> {
  if (e.releaseHold) await e.releaseHold(upTo);
  else await clearBlobHold(e.entity, upTo);
}

/**
 * True while `e` has a parked remote that still can't merge. The merge is
 * retried first, under the storage-key lock. Once it fits, the merged value is
 * written, the hold is released, and the caller pushes it in the same pass.
 */
async function isPushPaused(e: BlobEntity): Promise<boolean> {
  if (e.pushPaused) return e.pushPaused();
  if (!e.merge) return false;
  const hold = await readBlobHold(e.entity);
  if (!hold) return false;

  const result = await withKeyLock(e.storageKey, async () => {
    const local = await readJSONStrict<unknown>(e.storageKey, null);
    const merged = await runMerge(e, local, hold.value);
    const value = isHeldMerge(merged) ? merged.value : merged;
    const changed = fingerprint(value) !== fingerprint(local);
    if (changed) await writeFromSync(e, local, value);
    return { held: isHeldMerge(merged) ? merged : null, changed };
  });

  if (result.held) {
    if (result.held.pending !== hold.pending) {
      await setBlobHold(e.entity, { ...hold, pending: result.held.pending });
    }
  } else {
    await clearBlobHold(e.entity, hold.updatedAt);
  }
  if (result.changed) await reloadEntity(e);
  return result.held != null;
}

/**
 * Entities whose values are maps / sets of independent user edits, merged item
 * by item (`blob-items.ts`). 1: the value is the map or set. 2: an object whose
 * members are maps or sets (two id lists; a day → flags map).
 */
const ITEM_MERGE_DEPTH = new Map<string, ItemDepth>([
  ["fasting", 1],
  ["hajj_checklist", 1],
  ["umrah_checklist", 1],
  ["friday_checklist", 1],
  ["salah_guide_progress", 1],
  ["taharah_progress", 1],
  ["aqeedah_progress", 1],
  ["battles_progress", 1],
  ["prophets_progress", 1],
  ["learn_dua_progress", 1],
  ["tours_seen", 1],
  // Keyed collections (record id → record): a record edited on one device and
  // another record on a second device both survive; the newer edit of the same
  // record wins, and a delete is a tombstone. Lists reference personal adhkar by
  // id, so both merge per record (a lost adhkar would leave dangling list refs).
  ["custom_adhkar", 1],
  ["zikr_lists", 1],
  ["quran_guide_progress", 2],
  ["last_day_progress", 2],
  ["jannah_intentions", 2],
  ["jahannam_intentions", 2],
  // Per day: the later edit of a day's completed-Qaza counts wins, other days merge.
  ["qaza_daily_progress", 2],
]);

/**
 * The rule from before per-item merge, kept for values that are not item-shaped
 * (an array of objects, or a set on one side and a map on the other).
 */
function mergeUnion(localValue: unknown, remoteValue: unknown): unknown {
  if (localValue == null || isEmptyBlob(localValue)) return remoteValue;
  if (remoteValue == null || isEmptyBlob(remoteValue)) return localValue;

  if (Array.isArray(localValue) && Array.isArray(remoteValue)) {
    const seen = new Set<unknown>();
    const merged: unknown[] = [];
    for (const item of [...localValue, ...remoteValue]) {
      const key =
        typeof item === "string" || typeof item === "number" ? item : stableStringify(item);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    return merged;
  }

  if (
    typeof localValue === "object" &&
    typeof remoteValue === "object" &&
    !Array.isArray(localValue) &&
    !Array.isArray(remoteValue)
  ) {
    // Local keys win on conflict (same day edited on both devices).
    return { ...(remoteValue as object), ...(localValue as object) };
  }

  return remoteValue;
}

/** Refreshes the in-memory stores for the given applied blob entities (deduped). */
export async function reloadBlobStores(entities: Iterable<string>): Promise<void> {
  const seen = new Set<string>();
  const reloads: Promise<void>[] = [];
  for (const entity of entities) {
    if (seen.has(entity)) continue;
    seen.add(entity);
    const e = BLOB_BY_ENTITY.get(entity);
    if (e) reloads.push(reloadEntity(e));
  }
  await Promise.all(reloads);
}
