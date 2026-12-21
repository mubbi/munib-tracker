import { BACKUP_KEYS, DB_KEYS, MONTH_SHARDED_KEYS } from "@/db/keys";
import { readMonthShardedMap, replaceMonthShardedMap } from "@/db/month-shards";
import { readJSON, removeKey, writeJSON } from "@/db/store";
import {
  decryptBackupEnvelope,
  detectEncryptedBackup,
  type EncryptedBackupEnvelope,
  encryptBackupText,
} from "@/lib/vault/backup-envelope";
import { isVaultError } from "@/lib/vault/errors";

/**
 * Local backup export/import (NF-1.20). Serializes the user's tracking + content
 * data (not caches) to a portable JSON string they can save anywhere, and
 * restores it — no account required. The exact key set is {@link BACKUP_KEYS},
 * derived centrally from the key classification in `db/keys.ts`, so every
 * user-data key is captured and rebuildable caches (weather, remote editions,
 * hadith books, geocode) and device-local bookkeeping are excluded automatically.
 *
 * The month-sharded histories (`MONTH_SHARDED_KEYS`: prayer logs, zikr
 * progress) are written to the file as one whole `Record` under their base key,
 * exactly as builds before the split stored them, so old and new backups
 * restore on either build.
 */

const MONTH_SHARDED = new Set(MONTH_SHARDED_KEYS);

const BACKUP_VERSION = 1;

export type { EncryptedBackupEnvelope };

export interface BackupFile {
  app: "munib-tracker";
  version: number;
  exportedAt: string;
  data: Record<string, unknown>;
}

/** Serializes the user's data into a portable backup JSON string. */
export async function exportBackup(nowIso: string = new Date().toISOString()): Promise<string> {
  const data: Record<string, unknown> = {};
  for (const key of BACKUP_KEYS) {
    if (MONTH_SHARDED.has(key)) {
      const map = await readMonthShardedMap<unknown>(key);
      if (Object.keys(map).length > 0) data[key] = map;
      continue;
    }
    const value = await readJSON<unknown>(key, null);
    if (value != null) data[key] = value;
  }
  const file: BackupFile = {
    app: "munib-tracker",
    version: BACKUP_VERSION,
    exportedAt: nowIso,
    data,
  };
  return JSON.stringify(file);
}

/** `backup.error.<code>` in the catalogs. */
export type BackupError =
  | "invalid_json"
  | "wrong_format"
  | "unsupported_version"
  /** An encrypted backup whose header or ciphertext was damaged / truncated. */
  | "corrupt"
  /** The passphrase does not open this encrypted backup. */
  | "wrong_passphrase";

export type BackupParseResult =
  { ok: true; file: BackupFile; entries: number } | { ok: false; error: BackupError };

/** Validates a pasted backup string without writing anything. */
export function parseBackup(text: string): BackupParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as BackupFile).app !== "munib-tracker" ||
    typeof (parsed as BackupFile).data !== "object" ||
    (parsed as BackupFile).data === null
  ) {
    return { ok: false, error: "wrong_format" };
  }
  const file = parsed as BackupFile;
  if (typeof file.version !== "number" || file.version > BACKUP_VERSION) {
    return { ok: false, error: "unsupported_version" };
  }
  // Only restore keys we recognize, so a tampered file can't write arbitrary keys.
  const entries = Object.keys(file.data).filter((key) => BACKUP_KEYS.includes(key)).length;
  return { ok: true, file, entries };
}

/**
 * Optional passphrase protection (MOB-SEC-10): wraps a plaintext backup from
 * {@link exportBackup} in a versioned encrypted envelope
 * (`lib/vault/backup-envelope.ts`: scrypt + AES-256-GCM, the vault's primitives).
 */
export function encryptBackup(plaintext: string, passphrase: string): Promise<string> {
  return encryptBackupText(plaintext, passphrase);
}

/**
 * What a backup text is, before anything is written: an encrypted envelope
 * that needs its passphrase ({@link unlockBackup}), or a plaintext backup
 * already validated by {@link parseBackup}. A damaged or newer envelope is
 * reported as `corrupt` / `unsupported_version`.
 */
export type BackupTextResult =
  | { kind: "encrypted"; envelope: EncryptedBackupEnvelope }
  | { kind: "parsed"; result: BackupParseResult };

export function readBackupText(text: string): BackupTextResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    return { kind: "parsed", result: { ok: false, error: "invalid_json" } };
  }
  const detected = detectEncryptedBackup(parsed);
  if (detected.kind === "encrypted") return { kind: "encrypted", envelope: detected.envelope };
  if (detected.kind === "invalid") {
    return { kind: "parsed", result: { ok: false, error: detected.error } };
  }
  return { kind: "parsed", result: parseBackup(text) };
}

/**
 * Decrypts an encrypted backup and validates what's inside. Nothing is written:
 * a wrong passphrase or damaged file returns an error and leaves the device
 * untouched; only {@link applyBackup} on the returned file changes data.
 */
export async function unlockBackup(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
): Promise<BackupParseResult> {
  let plaintext: string;
  try {
    plaintext = await decryptBackupEnvelope(envelope, passphrase);
  } catch (error) {
    if (isVaultError(error, "vault-wrong-passphrase"))
      return { ok: false, error: "wrong_passphrase" };
    if (isVaultError(error, "vault-corrupt")) return { ok: false, error: "corrupt" };
    throw error;
  }
  const result = parseBackup(plaintext);
  // An envelope never holds another envelope or a non-backup; treat that as damage.
  return result.ok ? result : { ok: false, error: "corrupt" };
}

/**
 * Writes a validated backup's recognized keys back into storage as a full
 * replace of {@link BACKUP_KEYS}: values present in the file overwrite local
 * data, and any backed-up key absent (or null) in the file is removed so stale
 * local rows cannot survive a restore.
 */
export async function applyBackup(file: BackupFile): Promise<void> {
  await Promise.all(
    BACKUP_KEYS.map(async (key) => {
      if (MONTH_SHARDED.has(key)) {
        // Split into month rows; replaces every month (and any legacy row).
        await replaceMonthShardedMap(key, file.data[key] as Record<string, unknown> | null);
        return;
      }
      if (key in file.data && file.data[key] != null) {
        await writeJSON(key, file.data[key]);
      } else {
        await removeKey(key);
      }
    }),
  );
}

/**
 * After restoring a backup the local dataset is replaced wholesale, so the
 * device-local sync cursors are stale and would silently drop the restored data
 * from the next cloud sync: the delta-push watermark (`syncMetadata.lastPushedAt`)
 * skips records whose own `updatedAt` predates it, and the blob content
 * fingerprints (`blobSyncState`) no longer describe what's on disk. Clearing both
 * forces the next sync to re-offer the restored data to the server and re-pull,
 * reconciling everything by last-write-wins. A no-op for guests (who never sync)
 * — the keys are simply absent.
 */
export async function invalidateSyncStateAfterRestore(): Promise<void> {
  await Promise.all([removeKey(DB_KEYS.syncMetadata), removeKey(DB_KEYS.blobSyncState)]);
}
