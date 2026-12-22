import type {
  SyncPullResponseDto,
  SyncPushResponseDto,
  SyncRecordDto,
} from "@munib-tracker/api-client";
import type {
  PrayerId,
  PrayerLog,
  UserPreferences,
  ZikrProgress,
} from "@munib-tracker/shared/types";
import { isQazaPrayer } from "@munib-tracker/shared/validators";
import { stripPrivatePreferenceFields } from "@munib-tracker/shared/validators/private-sync";

import { syncPull, syncPush } from "@/api/endpoints";
import { SessionStore, type StoredSession } from "@/auth/session-store";
import {
  HadithRepository,
  PrayerRepository,
  PreferencesRepository,
  QazaRepository,
  QuranRepository,
  TombstoneRepository,
  ZikrRepository,
} from "@/db";
import { DB_KEYS } from "@/db/keys";
import type { HadithBookmark } from "@/db/repositories/hadith-repository";
import type { QuranBookmark } from "@/db/repositories/quran-repository";
import { readJSON, removeKey, updateJSON } from "@/db/store";
import { isAppReloadInProgress } from "@/lib/cloud-api-reload-gate";
import { reconcilePrivateMirrors } from "@/lib/private-sync";
import { hydrateRemoteConfig, isFeatureSwitchOn } from "@/lib/remote-config";
import {
  clearPreferencesDirty,
  filterRemotePreferencesPatch,
  hasPendingPreferenceChanges,
} from "@/lib/sync/preferences-cloud-sync";
import { withStorageChangesSuppressed } from "@/lib/sync/tracking-changes";
import { updateVaultSyncState } from "@/lib/vault/sync-state";
import { wipeLocalDeviceData } from "@/lib/wipe-local-data";
import {
  applyRemoteCustomTasbeeh,
  type CustomTasbeeh,
  customTasbeehStore,
  readCustomTasbeehBlob,
} from "@/stores/custom-tasbeeh-store";
import { applyRemoteDuaFavorites, readDuaFavoritesBlob } from "@/stores/dua-favorites-store";
import {
  applyRemoteDuroodFavorites,
  readDuroodFavoritesBlob,
} from "@/stores/durood-favorites-store";
import { applyRemoteNameFavorites, readNameFavoritesBlob } from "@/stores/name-favorites-store";
import { preferencesStore } from "@/stores/preferences-store";
import { quranStore } from "@/stores/quran-store";
import { trackerStore } from "@/stores/tracker-store";

import { buildSyncRecords } from "./records";

let blobSyncModuleForTests: typeof import("./blob-sync") | undefined;

/** Jest-only: avoid `require("./blob-sync")` in production (Metro would embed all progress corpora). */
export function __setBlobSyncModuleForTests(mod: typeof import("./blob-sync")): void {
  blobSyncModuleForTests = mod;
}

async function blobSync() {
  if (blobSyncModuleForTests) return blobSyncModuleForTests;
  return import("./blob-sync");
}

/**
 * Version of the pull cursor stored in {@link SyncMetadata}. Before version 2
 * the server compared `since` with each record's `updatedAt` (the editing
 * device's clock), so a record pushed after this device's last pull but edited
 * before it was never delivered. The server now compares `since` with its own
 * write time; metadata from an older version gets one full pull so whatever
 * this device already missed arrives. See {@link runSync}.
 */
export const SYNC_PULL_VERSION = 2;

/**
 * Records per push request and an upper bound on its JSON size. The API takes
 * at most 500 records and a 2 MB body per push; 600,000 characters stays under
 * 2 MB even if every character needs three UTF-8 bytes. One record larger than
 * that is sent on its own.
 */
export const SYNC_PUSH_CHUNK_RECORDS = 400;
export const SYNC_PUSH_CHUNK_CHARS = 600_000;

/** Records per pull page, and a stop for a server that never ends the pull. */
export const SYNC_PULL_PAGE_SIZE = 500;
const SYNC_PULL_MAX_PAGES = 5_000;

/**
 * Waits before repeating a request the server answered with 429 (its per-user
 * sync rate limit), when it names no `Retry-After`. After the last one the sync
 * fails and the next trigger tries again.
 */
export const SYNC_RATE_LIMIT_DELAYS_MS: readonly number[] = [2_000, 5_000, 15_000];
/** A `Retry-After` longer than this is not waited for inside one sync. */
export const SYNC_RETRY_AFTER_MAX_MS = 60_000;

let sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Jest-only: replace the back-off wait. */
export function __setSyncSleepForTests(fn: ((ms: number) => Promise<void>) | null): void {
  sleep = fn ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
}

function httpStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

/** Runs `request`, repeating it after a pause while the server answers 429. */
async function withRateLimitBackoff<T>(request: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      if (httpStatus(error) !== 429 || attempt >= SYNC_RATE_LIMIT_DELAYS_MS.length) throw error;
      const retryAfter = (error as { retryAfterMs?: unknown }).retryAfterMs;
      const wait =
        typeof retryAfter === "number" && retryAfter >= 0
          ? retryAfter
          : (SYNC_RATE_LIMIT_DELAYS_MS[attempt] ?? 0);
      if (wait > SYNC_RETRY_AFTER_MAX_MS) throw error;
      await sleep(wait);
    }
  }
}

const VAULT_STORAGE_KEYS: readonly string[] = [
  DB_KEYS.vaultKeyring,
  DB_KEYS.vaultMuhasabah,
  DB_KEYS.vaultDebts,
  DB_KEYS.vaultWasiyyah,
  DB_KEYS.vaultRelatives,
  DB_KEYS.vaultExcused,
  DB_KEYS.vaultKhushu,
  DB_KEYS.vaultFastingDebt,
];

/** Written by `reconcilePrivateMirrors`: the vault mirrors and their plaintext sources. */
const PRIVATE_MIRROR_KEYS: readonly string[] = [
  ...VAULT_STORAGE_KEYS,
  DB_KEYS.khushuJournal,
  DB_KEYS.prayerLogs,
  // Fasting-day claims from another device, and the duplicates they void.
  DB_KEYS.fastingDayClaims,
  DB_KEYS.qazaOps,
  DB_KEYS.qazaRoza,
];

/** Written when the tracker store is refreshed from disk. */
const TRACKER_KEYS: readonly string[] = [
  DB_KEYS.prayerLogs,
  DB_KEYS.zikrProgress,
  DB_KEYS.qazaCounters,
  DB_KEYS.qazaRoza,
  DB_KEYS.qazaSchedule,
  DB_KEYS.qazaDailyProgress,
  DB_KEYS.qazaDailyPlans,
];

/** Storage keys the typed apply paths write, per sync entity. */
const TYPED_ENTITY_KEYS: Readonly<Record<string, readonly string[]>> = {
  prayer_logs: [DB_KEYS.prayerLogs],
  zikr_progress: [DB_KEYS.zikrProgress],
  qaza_entries: [DB_KEYS.qazaCounters, DB_KEYS.qazaRoza],
  dua_favorites: [DB_KEYS.duaFavorites, DB_KEYS.duaFavoritesUpdatedAt, DB_KEYS.duaFavoritesItems],
  durood_favorites: [
    DB_KEYS.duroodFavorites,
    DB_KEYS.duroodFavoritesUpdatedAt,
    DB_KEYS.duroodFavoritesItems,
  ],
  name_favorites: [
    DB_KEYS.nameFavorites,
    DB_KEYS.nameFavoritesUpdatedAt,
    DB_KEYS.nameFavoritesItems,
  ],
  quran_bookmarks: [
    DB_KEYS.quranBookmarks,
    DB_KEYS.quranBookmarksUpdatedAt,
    DB_KEYS.quranBookmarksRemoved,
  ],
  quran_last_read: [DB_KEYS.quranLastRead],
  hadith_bookmarks: [
    DB_KEYS.hadithBookmarks,
    DB_KEYS.hadithBookmarksUpdatedAt,
    DB_KEYS.hadithBookmarksRemoved,
  ],
  custom_tasbeeh: [DB_KEYS.customTasbeeh, DB_KEYS.customTasbeehUpdatedAt],
  // Applying these refreshes the tracker store (the op log also rewrites the counters).
  qaza_ops: TRACKER_KEYS,
  qaza_schedule: TRACKER_KEYS,
  qaza_daily_progress: TRACKER_KEYS,
  qaza_daily_plans: TRACKER_KEYS,
};

/**
 * The storage keys applying `records` writes, i.e. the only keys whose write
 * signals may be ignored meanwhile (MOB-Q-20): a local edit of any other key
 * during the apply is still pushed promptly. Blob entities are not listed:
 * `blob-sync` marks its own writes (`fromSync`), so even an edit of the very
 * blob being merged keeps its signal. `undefined` (everything) for a reset
 * marker, which wipes the device.
 */
function keysWrittenByApply(records: SyncRecordDto[]): string[] | undefined {
  const keys = new Set<string>();
  for (const record of records) {
    const entity = record.entity as string;
    if (entity === "data_reset") return undefined;
    if (entity.startsWith("vault_")) for (const key of VAULT_STORAGE_KEYS) keys.add(key);
    for (const key of TYPED_ENTITY_KEYS[entity] ?? []) keys.add(key);
  }
  return [...keys];
}

export interface SyncMetadata {
  /**
   * The account these cursors belong to. Cursors are per account: reusing them
   * after signing in to a different account would skip that account's older
   * records on pull (and its older local rows on push). See {@link readMetaFor}.
   */
  accountId?: string;
  /**
   * D46 one-time cleanup done for this account: preferences and excused prayer
   * logs were re-pushed without their private fields (so the server copy loses
   * the old plaintext).
   */
  privacyCleanup?: 1;
  /** Server clock at our last successful pull — the `since` cursor for the next pull. */
  lastSyncedAt?: string;
  /** {@link SYNC_PULL_VERSION} that `lastSyncedAt` was written under. */
  pullVersion?: number;
  /**
   * `updatedAt` of the newest server reset marker (`data_reset`) this device
   * has handled. The server sends recent records again on every pull (its
   * overlap margin), the marker included, and a reset must wipe only once.
   */
  lastResetAt?: string;
  /** Local clock at our last successful push — the watermark for delta pushes. */
  lastPushedAt?: string;
  /** Local clock when the last sync outcome below was recorded (NF-2.19). */
  lastOutcomeAt?: string;
  /** Records accepted by the server on the last push. */
  lastPushed?: number;
  /** Records pulled from other devices on the last sync. */
  lastPulled?: number;
  /**
   * Records where the server had a newer version and its copy was kept — a
   * last-write-wins conflict that was auto-resolved (NF-2.19).
   */
  lastConflicts?: number;
  /** Distinct entity types that had a conflict on the last sync. */
  lastConflictEntities?: string[];
}

export type SyncResult =
  | { status: "skipped"; reason: "guest" | "offline" | "reload" }
  | { status: "ok"; pushed: number; pulled: number; conflicts: number };

async function readMeta(): Promise<SyncMetadata> {
  return readJSON<SyncMetadata>(DB_KEYS.syncMetadata, {});
}

/**
 * The cursors for `accountId`. When they were written for a different account
 * (sign-out → sign in to another one on the same device), every per-account
 * sync cursor is dropped so the next sync is a full push + full pull reconciled
 * by last-write-wins: the pull cursor and push watermark, the blob content
 * fingerprints, the parked blob merges and the parked vault records (another
 * account's server ciphertext — the vault sync switch itself is kept).
 * Cursors written before `accountId` existed are adopted as-is.
 */
async function readMetaFor(accountId: string): Promise<SyncMetadata> {
  const meta = await readMeta();
  if (meta.accountId == null || meta.accountId === accountId) return meta;
  await Promise.all([
    removeKey(DB_KEYS.syncMetadata),
    removeKey(DB_KEYS.blobSyncState),
    removeKey(DB_KEYS.blobSyncHold),
    updateVaultSyncState((state) => ({ ...state, inbox: {} })),
  ]);
  return {};
}

/** `a` is at or before `b` (ISO timestamps, compared as instants). */
function isAtOrBefore(a: string, b: string): boolean {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return Number.isNaN(ta) || Number.isNaN(tb) ? a <= b : ta <= tb;
}

/** The latest of the given ISO timestamps (`undefined` when none is given). */
function latestOf(...times: (string | undefined)[]): string | undefined {
  let latest: string | undefined;
  for (const time of times) {
    if (time && (!latest || !isAtOrBefore(time, latest))) latest = time;
  }
  return latest;
}

/**
 * Records that this device already handled the server reset marker written at
 * `resetAt`, after "Reset app data" wiped it locally (which also erased the
 * sync metadata). Call it after the local wipe, with the `resetAt` the server
 * answered for `accountId`.
 *
 * Without it the next sync starts with no metadata: a full pull that returns
 * the marker, which would wipe the device a second time (PIN, reminders,
 * device settings and everything entered since the reset). With it, a marker
 * at or before `resetAt` only filters out what it superseded, while a newer
 * one (another reset since) still wipes.
 *
 * Every other cursor is cleared on purpose, so the next sync is a full push of
 * what was entered since the reset and a full pull of the account's data after
 * it (`pullVersion` unset: the cursor-less pull of {@link runSync}).
 */
export async function markResetHandled(accountId: string, resetAt: string): Promise<void> {
  await updateJSON<SyncMetadata>(DB_KEYS.syncMetadata, {}, (meta) => {
    const known = meta.accountId === accountId ? meta.lastResetAt : undefined;
    return {
      accountId,
      // The server copy was wiped by the reset: no old plaintext is left there.
      privacyCleanup: 1,
      lastResetAt: latestOf(known, resetAt),
    };
  });
}

let rememberedServerReset: { accountId: string; resetAt: string } | null = null;

/**
 * The account's server data was just reset (`POST /auth/reset-app-data`).
 * Held in memory until the local wipe has run — the wipe deletes the sync
 * metadata — then recorded by {@link markRememberedResetHandled}.
 */
export function rememberServerReset(accountId: string, resetAt: string): void {
  rememberedServerReset = { accountId, resetAt };
}

/** Call after `wipeLocalDeviceData()` that follows a server reset. */
export async function markRememberedResetHandled(): Promise<void> {
  const pending = rememberedServerReset;
  rememberedServerReset = null;
  if (pending) await markResetHandled(pending.accountId, pending.resetAt);
}

/** Public accessor for the last sync/push timestamps (drives the sync-status UI). */
export async function readSyncMetadata(): Promise<SyncMetadata> {
  return readMeta();
}

/**
 * Applies pulled (or conflict) records to the local database. Every write goes
 * through a repository method that enforces last-write-wins on `updatedAt` and
 * preserves the server timestamp, so a newer offline edit is never clobbered and
 * applied records don't get re-stamped (which would cause sync ping-pong).
 *
 * That makes applying idempotent: the same record can arrive any number of
 * times (the server re-sends recent ones, and a full pull re-sends all of
 * them) without changing the outcome. The exception is the reset marker, which
 * wipes the device: a marker at or before `handledResetAt` was handled already
 * and only filters out what it superseded.
 *
 * Returns the `updatedAt` of the newest reset marker in `records`, if any.
 */
async function applyRemoteRecords(
  records: SyncRecordDto[],
  handledResetAt?: string,
): Promise<string | undefined> {
  const resetMarker = records
    .filter((record) => (record.entity as string) === "data_reset")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (resetMarker && !(handledResetAt && isAtOrBefore(resetMarker.updatedAt, handledResetAt))) {
    await wipeLocalDeviceData();
  }
  const applicableRecords = resetMarker
    ? records.filter(
        (record) =>
          (record.entity as string) !== "data_reset" && record.updatedAt > resetMarker.updatedAt,
      )
    : records;

  const { applyRemoteBlob, isBlobEntity, reloadBlobStores } = await blobSync();
  const reloadBlobEntities = new Set<string>();
  for (const record of applicableRecords) {
    const data = record.data as Record<string, unknown>;
    // Generic blob entities (fasting, learning progress, qaza schedule, …) are
    // applied through the content-hash path and their stores reloaded in bulk.
    if (isBlobEntity(record.entity)) {
      if (await applyRemoteBlob(record.entity, data, record.updatedAt)) {
        reloadBlobEntities.add(record.entity);
      }
      continue;
    }
    switch (record.entity) {
      case "prayer_logs": {
        if (record.deletedAt) {
          const prayerId = data.prayerId as PrayerId | undefined;
          const date = data.date as string | undefined;
          if (prayerId && date) {
            // Last-write-wins like every other apply: a log written after the
            // deletion (a re-sent tombstone, or one that arrives late) is kept.
            const local = await PrayerRepository.getLog(prayerId, date);
            if (!local || local.updatedAt <= record.updatedAt) {
              // Applying a server-originated deletion — don't echo a tombstone back.
              await PrayerRepository.remove(prayerId, date, { tombstone: false });
            }
          }
        } else {
          await PrayerRepository.applyRemoteLog(data as unknown as PrayerLog);
        }
        break;
      }
      case "zikr_progress": {
        if (record.deletedAt) break;
        await ZikrRepository.applyRemoteProgress(data as unknown as ZikrProgress);
        break;
      }
      case "qaza_entries": {
        // D78: a current build derives these numbers from the op log, which
        // syncs as `qaza_ops`. Only a build without the log sends numbers that
        // have to be taken as they are (as a set at their `updatedAt`).
        if (data.ops === 1) break;
        if (record.id === "roza") {
          await QazaRepository.applyRemoteRoza({
            remaining: Number(data.remaining ?? 0),
            completed: Number(data.completed ?? 0),
            estimatedMissed:
              data.estimatedMissed != null ? Number(data.estimatedMissed) : undefined,
            updatedAt: record.updatedAt,
          });
        } else if (isQazaPrayer(record.id)) {
          await QazaRepository.applyRemoteCounter(record.id, {
            prayerId: record.id,
            remaining: Number(data.remaining ?? 0),
            completed: Number(data.completed ?? 0),
            updatedAt: record.updatedAt,
          });
        }
        break;
      }
      case "preferences": {
        // D46: the excused period never comes from the plaintext record (an
        // old client or old server row); it arrives through the vault only.
        const patch = filterRemotePreferencesPatch(
          stripPrivatePreferenceFields(data) as Partial<UserPreferences>,
          hasPendingPreferenceChanges(),
        );
        await PreferencesRepository.applyRemotePreferences({
          ...patch,
          updatedAt: record.updatedAt,
        });
        break;
      }
      case "favorites": {
        const ids = Array.isArray(data.ids) ? (data.ids as string[]) : [];
        const order = Array.isArray(data.order) ? (data.order as string[]) : ids;
        await PreferencesRepository.applyRemoteFavorites(ids, order, record.updatedAt);
        break;
      }
      case "dua_favorites": {
        if (record.deletedAt) break;
        const order = Array.isArray(data.order) ? (data.order as string[]) : [];
        await applyRemoteDuaFavorites(order, record.updatedAt, {
          added: data.added,
          removed: data.removed,
        });
        break;
      }
      case "durood_favorites": {
        if (record.deletedAt) break;
        const order = Array.isArray(data.order) ? (data.order as string[]) : [];
        await applyRemoteDuroodFavorites(order, record.updatedAt, {
          added: data.added,
          removed: data.removed,
        });
        break;
      }
      case "name_favorites": {
        if (record.deletedAt) break;
        const order = Array.isArray(data.order) ? (data.order as string[]) : [];
        await applyRemoteNameFavorites(order, record.updatedAt, {
          added: data.added,
          removed: data.removed,
        });
        break;
      }
      case "quran_bookmarks": {
        if (record.deletedAt) break;
        const list = Array.isArray(data.bookmarks) ? (data.bookmarks as QuranBookmark[]) : [];
        await QuranRepository.applyRemoteBookmarks(list, record.updatedAt, data.removed);
        break;
      }
      case "quran_last_read": {
        if (record.deletedAt) break;
        const surah = Number(data.surah);
        const ayah = Number(data.ayah);
        if (!Number.isFinite(surah) || !Number.isFinite(ayah)) break;
        await QuranRepository.applyRemoteLastRead({
          surah,
          ayah,
          updatedAt: (data.updatedAt as string | undefined) ?? record.updatedAt,
        });
        break;
      }
      case "hadith_bookmarks": {
        if (record.deletedAt) break;
        const list = Array.isArray(data.bookmarks) ? (data.bookmarks as HadithBookmark[]) : [];
        await HadithRepository.applyRemoteBookmarks(list, record.updatedAt, data.removed);
        break;
      }
      case "custom_tasbeeh": {
        if (record.deletedAt) break;
        const items = Array.isArray(data.items) ? (data.items as CustomTasbeeh[]) : [];
        await applyRemoteCustomTasbeeh(items, record.updatedAt);
        break;
      }
    }
  }
  await reloadBlobStores(reloadBlobEntities);
  return resetMarker?.updatedAt;
}

/** Splits `records` into push requests the API accepts (count and body size). */
export function chunkPushRecords(records: SyncRecordDto[]): SyncRecordDto[][] {
  const chunks: SyncRecordDto[][] = [];
  let current: SyncRecordDto[] = [];
  let chars = 0;
  for (const record of records) {
    const size = JSON.stringify(record).length;
    if (
      current.length > 0 &&
      (current.length >= SYNC_PUSH_CHUNK_RECORDS || chars + size > SYNC_PUSH_CHUNK_CHARS)
    ) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(record);
    chars += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Pushes `records` in chunks, one request at a time. If a chunk fails the sync
 * fails and the push watermark stays where it was, so the next sync sends
 * everything again; chunks the server already took are no-ops there (equal
 * `updatedAt`).
 */
async function pushRecords(
  session: StoredSession,
  records: SyncRecordDto[],
): Promise<SyncPushResponseDto> {
  const result: SyncPushResponseDto = { accepted: 0, conflicts: [], serverTime: "" };
  let accessToken = session.accessToken;
  for (const [index, chunk] of chunkPushRecords(records).entries()) {
    // An earlier chunk may have refreshed an expired token (apiFetch's 401 handler).
    if (index > 0) accessToken = (await SessionStore.get())?.accessToken ?? accessToken;
    const token = accessToken;
    const response = await withRateLimitBackoff(() => syncPush(token, chunk));
    result.accepted += response.accepted;
    result.conflicts.push(...response.conflicts);
    result.serverTime = response.serverTime;
  }
  return result;
}

/**
 * Pulls every page of the changes since `since`. The pages are applied together
 * afterwards: a reset marker and the records it supersedes can be on different
 * pages. `serverTime` is the same on every page and becomes the next cursor
 * only once the whole pull has been applied.
 */
async function pullRecords(
  initialToken: string,
  since: string | undefined,
  legacySince: string | undefined,
): Promise<SyncPullResponseDto & { paged: boolean }> {
  const changes: SyncRecordDto[] = [];
  let cursor: string | undefined;
  let accessToken = initialToken;
  for (let page = 0; page < SYNC_PULL_MAX_PAGES; page += 1) {
    // An earlier page may have refreshed an expired token (apiFetch's 401 handler).
    if (page > 0) accessToken = (await SessionStore.get())?.accessToken ?? accessToken;
    const token = accessToken;
    let response: SyncPullResponseDto;
    try {
      const position = cursor;
      response = await withRateLimitBackoff(() =>
        syncPull(
          token,
          // The cursor carries the position; `since` only starts the pull.
          position ? undefined : since,
          position
            ? { limit: SYNC_PULL_PAGE_SIZE, cursor: position }
            : { limit: SYNC_PULL_PAGE_SIZE },
        ),
      );
    } catch (error) {
      // An API from before paging rejects the unknown `limit` parameter (400).
      // Ask once the way older builds do, with the cursor they would send.
      if (page > 0 || httpStatus(error) !== 400) throw error;
      const whole = await withRateLimitBackoff(() => syncPull(token, legacySince));
      return { changes: whole.changes, serverTime: whole.serverTime, paged: false };
    }
    changes.push(...response.changes);
    if (!response.nextCursor) return { changes, serverTime: response.serverTime, paged: true };
    cursor = response.nextCursor;
  }
  throw new Error("Cloud sync pull did not finish");
}

/**
 * Records re-pushed once (D46) so the server's copy is rewritten without the
 * plaintext it used to hold: the preferences record and every excused prayer
 * log (both already stripped by `buildSyncRecords`). Their own `updatedAt` is
 * reused, so last-write-wins on the server is unchanged.
 */
function isPrivacyCleanupRecord(record: SyncRecordDto): boolean {
  if (record.entity === "preferences") return true;
  return record.entity === "prayer_logs" && (record.data as Partial<PrayerLog>)?.isExcused === true;
}

/**
 * Push local changes then pull remote changes (last-write-wins on `updatedAt`).
 * Guest accounts never sync — the server returns 403 for them anyway.
 *
 * The pull cursor (`lastSyncedAt`) is the server's clock, never this device's
 * and never a record's `updatedAt`: the server returns everything it has
 * written since that moment. Metadata written before {@link SYNC_PULL_VERSION}
 * gets one full pull instead (the cursor is ignored once). That is safe because
 * applying is idempotent (see {@link applyRemoteRecords}); local-only edits are
 * pushed first and anything newer on the device wins. A reset marker from
 * before the old cursor was already handled then, so it does not wipe again.
 */
export async function runSync(session: StoredSession): Promise<SyncResult> {
  if (session.accountType === "guest") return { status: "skipped", reason: "guest" };
  if (isAppReloadInProgress()) return { status: "skipped", reason: "reload" };

  const meta = await readMetaFor(session.userId);
  // D85: ops can pause uploads. Pull still runs; local changes stay queued (the
  // watermark, tombstones and dirty preferences are kept) and go up once resumed.
  await hydrateRemoteConfig();
  const uploadPaused = !isFeatureSwitchOn("cloud_sync_upload");
  // Watermark must precede reads so an edit that lands while this sync is
  // reading still has updatedAt > lastPushedAt and is included on the next push.
  const nowIso = new Date().toISOString();
  // D46: local edits of the excused period / khushu journal → their vault docs
  // (no-op while vault sync is off), so the blob push below carries them.
  // Writes made by sync itself are pushed by this pass (or came from the server),
  // so they must not schedule another sync — see `withStorageChangesSuppressed`.
  // Only the keys it writes are muted: an unrelated local edit made meanwhile
  // keeps its signal and is pushed promptly (MOB-Q-20).
  await withStorageChangesSuppressed(() => reconcilePrivateMirrors(nowIso), PRIVATE_MIRROR_KEYS);

  const [
    prayerLogs,
    zikrProgress,
    qazaCounters,
    roza,
    preferences,
    tombstones,
    duaFavorites,
    duroodFavorites,
    nameFavorites,
    quranBookmarks,
    quranBookmarksUpdatedAt,
    quranBookmarksRemoved,
    quranLastRead,
    hadithBookmarks,
    hadithBookmarksUpdatedAt,
    hadithBookmarksRemoved,
    customTasbeeh,
  ] = await Promise.all([
    PrayerRepository.getAll(),
    ZikrRepository.getAll(),
    QazaRepository.getCounters(),
    QazaRepository.getRoza(),
    PreferencesRepository.get(),
    TombstoneRepository.getAll(),
    readDuaFavoritesBlob(),
    readDuroodFavoritesBlob(),
    readNameFavoritesBlob(),
    QuranRepository.getBookmarks(),
    QuranRepository.getBookmarksUpdatedAt(),
    QuranRepository.getBookmarksRemoved(),
    QuranRepository.getLastRead(),
    HadithRepository.getBookmarks(),
    HadithRepository.getBookmarksUpdatedAt(),
    HadithRepository.getBookmarksRemoved(),
    readCustomTasbeehBlob(),
  ]);

  const typedRecords = buildSyncRecords({
    nowIso,
    prayerLogs,
    zikrProgress,
    qazaCounters,
    roza,
    preferences,
    tombstones,
    duaFavorites,
    duroodFavorites,
    nameFavorites,
    quranBookmarks,
    quranBookmarksUpdatedAt,
    quranBookmarksRemoved,
    quranLastRead,
    hadithBookmarks,
    hadithBookmarksUpdatedAt,
    hadithBookmarksRemoved,
    customTasbeeh,
  });
  // Blob entities (fasting, khatm, learning progress, qaza schedule, …) detect
  // their own changes/deletions via a content-hash tracker; merge them in so the
  // same delta filter and last-write-wins push apply uniformly.
  const blobRecords = await (await blobSync()).buildBlobRecords(nowIso);
  const allRecords = [...typedRecords, ...blobRecords];

  // Delta push: only send records changed since our last successful push, plus
  // every tombstone (until the server acknowledges the deletion). The first sync
  // (no watermark yet) pushes everything so the account starts fully populated.
  const since = meta.lastPushedAt;
  // Only a device that synced before D46 can have put plaintext on the server.
  const needsCleanup = meta.privacyCleanup !== 1 && meta.lastSyncedAt != null;
  const changed = since
    ? allRecords.filter(
        (record) =>
          record.deletedAt != null ||
          record.updatedAt > since ||
          (needsCleanup && isPrivacyCleanupRecord(record)),
      )
    : allRecords;
  const records = uploadPaused ? [] : changed;

  // Pull-only syncs are common on foreground. Do not POST an empty change set.
  const pushResult: SyncPushResponseDto =
    records.length > 0
      ? await pushRecords(session, records)
      : { accepted: 0, conflicts: [], serverTime: nowIso };
  // The server resolved these in favour of another device — take its version.
  if (pushResult.conflicts.length) {
    await withStorageChangesSuppressed(
      () => applyRemoteRecords(pushResult.conflicts),
      keysWrittenByApply(pushResult.conflicts),
    );
  }

  // Pull before clearing tombstones / advancing watermarks. If pull fails after a
  // successful push, deletions must remain queued so the next sync re-pushes them.
  // A push may have refreshed an expired native token through apiFetch's 401
  // handler. Read the persisted session so pull does not retry with the old JWT.
  const currentSession = await SessionStore.get();
  const cursorIsCurrent = meta.pullVersion === SYNC_PULL_VERSION;
  const pullResult = await pullRecords(
    currentSession?.accessToken ?? session.accessToken,
    cursorIsCurrent ? meta.lastSyncedAt : undefined,
    meta.lastSyncedAt,
  );
  // Before version 2 the reset marker was delivered by its own (server) time,
  // so one at or before the old cursor has been handled on this device.
  const handledResetAt = meta.lastResetAt ?? (cursorIsCurrent ? undefined : meta.lastSyncedAt);
  const appliedKeys = keysWrittenByApply(pullResult.changes);
  const pulledResetAt = await withStorageChangesSuppressed(
    async () => {
      const resetAt = pullResult.changes.length
        ? await applyRemoteRecords(pullResult.changes, handledResetAt)
        : undefined;
      // D46: vault docs merged from other devices → the local excused period / journal.
      await reconcilePrivateMirrors(nowIso);
      return resetAt;
    },
    appliedKeys && [...appliedKeys, ...PRIVATE_MIRROR_KEYS],
  );

  // Deletions we pushed were accepted (or superseded by a conflict applied above).
  // Any tombstone created during this sync is not in `tombstones` and is preserved.
  if (tombstones.length && !uploadPaused) {
    await withStorageChangesSuppressed(
      () => TombstoneRepository.clear(tombstones.map((t) => ({ entity: t.entity, id: t.id }))),
      [DB_KEYS.tombstones],
    );
  }

  // Record the merge outcome so the sync-status UI can surface auto-resolved
  // last-write-wins conflicts and cross-device changes (NF-2.19).
  const conflictEntities = [...new Set(pushResult.conflicts.map((record) => record.entity))];
  const outcome = {
    lastOutcomeAt: nowIso,
    lastPushed: pushResult.accepted,
    lastPulled: pullResult.changes.length,
    lastConflicts: pushResult.conflicts.length,
    lastConflictEntities: conflictEntities,
  } satisfies SyncMetadata;
  // Read-modify-write under the key lock: another writer (the preferences push,
  // `markResetHandled`) may have changed the metadata while this sync ran.
  await updateJSON<SyncMetadata>(DB_KEYS.syncMetadata, {}, (current) => {
    const sameAccount = current.accountId === session.userId;
    const handledNow = latestOf(meta.lastResetAt, pulledResetAt);
    // A reset handled on this device while the sync ran (`markResetHandled`
    // after a local wipe): its cleared cursors must stay cleared, so the next
    // sync pulls everything after that reset.
    if (
      sameAccount &&
      current.lastResetAt &&
      !(handledNow && isAtOrBefore(current.lastResetAt, handledNow))
    ) {
      return { ...current, ...outcome };
    }
    return {
      accountId: session.userId,
      privacyCleanup: 1,
      lastSyncedAt: pullResult.serverTime,
      // An API from before the server change cursor answered (unpaged fallback):
      // the one-time full pull is still owed once it is updated.
      pullVersion: pullResult.paged ? SYNC_PULL_VERSION : meta.pullVersion,
      lastResetAt: latestOf(handledNow, sameAccount ? current.lastResetAt : undefined),
      // Preserve the watermark when no push occurred so a concurrent local write
      // cannot be skipped by an empty foreground sync.
      lastPushedAt: records.length > 0 ? nowIso : meta.lastPushedAt,
      ...outcome,
    };
  });

  // Refresh in-memory stores so the UI reflects merged data. The dua-favorites
  // and custom-tasbeeh apply helpers self-update when loaded; the Qur'an store
  // reads bookmarks/last-read from the repository, so reload it if it is live.
  await withStorageChangesSuppressed(
    () =>
      Promise.all([
        trackerStore.getState().refresh(),
        preferencesStore.getState().refreshFromDb(),
        quranStore.getState().isReady ? quranStore.getState().load() : Promise.resolve(),
        customTasbeehStore.getState().isReady
          ? customTasbeehStore.getState().load()
          : Promise.resolve(),
      ]),
    TRACKER_KEYS,
  );

  if (!uploadPaused) clearPreferencesDirty();

  return {
    status: "ok",
    pushed: pushResult.accepted,
    pulled: pullResult.changes.length,
    conflicts: pushResult.conflicts.length,
  };
}
