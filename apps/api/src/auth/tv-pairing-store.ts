import { createHash, randomBytes } from "node:crypto";
import { safeEqual } from "../common/cron-secret";
import { redisNamespace } from "../redis/cacheKeys";
import { getRedisClient } from "../redis/redisClient";
import type { AuthSessionResponseDto } from "./dto/auth.dto";

const TTL_MS = 10 * 60 * 1000;
/** Unambiguous alphabet (no 0/O/1/I). */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;
/**
 * A claimed pairing holds a live session in the store, so it is kept only long
 * enough for the TV's next few polls (it polls every ~2.5 s).
 */
const READY_TTL_MS = 2 * 60 * 1000;

type TvPairingBase = {
  createdAt: number;
  /**
   * SHA-256 hex of the TV-only poll secret. Present for pairings started by a
   * client that asked for one: only a poll presenting the secret may collect
   * the session, so the code shown on screen is no longer a credential.
   * Absent for pairings from older TV builds (code-only polling).
   */
  pollSecretHash?: string;
};

export type TvPairingPending = TvPairingBase & {
  status: "pending";
};

export type TvPairingReady = TvPairingBase & {
  status: "ready";
  session: AuthSessionResponseDto;
};

export type TvPairingRecord = TvPairingPending | TvPairingReady;

type MemoryEntry = { record: TvPairingRecord; expiresAt: number };

const memory = new Map<string, MemoryEntry>();

function redisKey(code: string): string {
  return `${redisNamespace()}:tv-pair:${code}`;
}

function pruneMemory(now = Date.now()): void {
  for (const [code, entry] of memory) {
    if (entry.expiresAt <= now) memory.delete(code);
  }
}

export function generateTvPairingCode(): string {
  const alphabetLen = CODE_ALPHABET.length;
  // Rejection sampling avoids modulo bias from cryptographically secure bytes.
  const maxUnbiased = Math.floor(256 / alphabetLen) * alphabetLen;
  let out = "";
  while (out.length < CODE_LENGTH) {
    const bytes = randomBytes(CODE_LENGTH - out.length);
    for (const byte of bytes) {
      if (byte >= maxUnbiased) continue;
      out += CODE_ALPHABET[byte % alphabetLen];
      if (out.length === CODE_LENGTH) break;
    }
  }
  return out;
}

/** 256-bit secret the TV keeps in memory and never displays. */
export function generateTvPollSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function hashTvPollSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/**
 * Whether a poll may read `record`. Secret-protected pairings need the matching
 * secret (constant-time); legacy pairings are readable by code alone, but only
 * through the legacy route (a caller that presents a secret expects protection).
 */
export function tvPollSecretMatches(record: TvPairingRecord, pollSecret?: string): boolean {
  const presented = pollSecret?.trim();
  if (!record.pollSecretHash) return !presented;
  if (!presented) return false;
  return safeEqual(hashTvPollSecret(presented), record.pollSecretHash);
}

export function normalizeTvPairingCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function formatTvPairingCode(code: string): string {
  const normalized = normalizeTvPairingCode(code);
  if (normalized.length !== CODE_LENGTH) return normalized;
  return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
}

export async function saveTvPairing(
  code: string,
  record: TvPairingRecord,
  ttlMs = TTL_MS,
): Promise<void> {
  const expiresAt = Date.now() + ttlMs;
  pruneMemory();
  memory.set(code, { record, expiresAt });

  const redis = getRedisClient();
  if (!redis?.isOpen) return;
  try {
    await redis.set(redisKey(code), JSON.stringify(record), {
      EX: Math.max(1, Math.ceil(ttlMs / 1000)),
    });
  } catch {
    // Memory already holds the record.
  }
}

export async function loadTvPairing(code: string): Promise<TvPairingRecord | null> {
  const normalized = normalizeTvPairingCode(code);
  if (!normalized) return null;

  const redis = getRedisClient();
  if (redis?.isOpen) {
    try {
      const raw = await redis.get(redisKey(normalized));
      if (typeof raw === "string" && raw.length > 0) {
        return JSON.parse(raw) as TvPairingRecord;
      }
    } catch {
      // Fall through to memory.
    }
  }

  pruneMemory();
  const entry = memory.get(normalized);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memory.delete(normalized);
    return null;
  }
  return entry.record;
}

export async function deleteTvPairing(code: string): Promise<void> {
  const normalized = normalizeTvPairingCode(code);
  memory.delete(normalized);
  const redis = getRedisClient();
  if (!redis?.isOpen) return;
  try {
    await redis.del(redisKey(normalized));
  } catch {
    // Ignore.
  }
}

/**
 * Atomically removes and returns a pairing so exactly one poller can collect a
 * ready session. Redis `GETDEL` decides the winner across instances; the
 * in-memory copy is the authority only when Redis is unavailable.
 */
export async function takeTvPairing(code: string): Promise<TvPairingRecord | null> {
  const normalized = normalizeTvPairingCode(code);
  if (!normalized) return null;

  pruneMemory();
  const entry = memory.get(normalized);
  memory.delete(normalized);
  const fromMemory = entry && entry.expiresAt > Date.now() ? entry.record : null;

  const redis = getRedisClient();
  if (redis?.isOpen) {
    try {
      const raw = await redis.getDel(redisKey(normalized));
      return typeof raw === "string" && raw.length > 0
        ? (JSON.parse(raw) as TvPairingRecord)
        : null;
    } catch {
      // Fall through to the memory copy.
    }
  }
  return fromMemory;
}

/** Per-instance claim reservations (code → expiry), used when Redis is unavailable. */
const claimMemory = new Map<string, number>();

function claimRedisKey(code: string): string {
  return `${redisNamespace()}:tv-pair-claim:${code}`;
}

/**
 * Atomically reserves the right to claim a pending pairing: exactly one caller
 * wins, so exactly one phone mints a session for the TV. Redis `SET NX PX`
 * decides across instances; without Redis the in-memory check-and-set runs in
 * one synchronous step (atomic within this instance). The reservation lives as
 * long as the pairing could (`ttlMs`, at least one second).
 */
export async function reserveTvPairingClaim(code: string, ttlMs: number): Promise<boolean> {
  const normalized = normalizeTvPairingCode(code);
  if (!normalized) return false;
  const ttl = Math.max(1000, Math.ceil(ttlMs));

  const redis = getRedisClient();
  if (redis?.isOpen) {
    try {
      const reply = await redis.set(claimRedisKey(normalized), "1", { NX: true, PX: ttl });
      return reply === "OK";
    } catch {
      // Fall through to the per-instance reservation.
    }
  }

  const now = Date.now();
  for (const [held, expiresAt] of claimMemory) {
    if (expiresAt <= now) claimMemory.delete(held);
  }
  if (claimMemory.has(normalized)) return false;
  claimMemory.set(normalized, now + ttl);
  return true;
}

/** Gives a reservation back (the winner failed before the session was stored). */
export async function releaseTvPairingClaim(code: string): Promise<void> {
  const normalized = normalizeTvPairingCode(code);
  if (!normalized) return;
  claimMemory.delete(normalized);
  const redis = getRedisClient();
  if (!redis?.isOpen) return;
  try {
    await redis.del(claimRedisKey(normalized));
  } catch {
    // Expires on its own.
  }
}

/** Test helper. */
export function resetTvPairingMemory(): void {
  memory.clear();
  claimMemory.clear();
}

export const TV_PAIRING_TTL_MS = TTL_MS;
export const TV_PAIRING_READY_TTL_MS = READY_TTL_MS;
