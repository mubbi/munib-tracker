import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { vaultCrypto } from "./crypto";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode, wipeBytes } from "./encoding";
import { VAULT_IV_BYTES, VAULT_KEY_BYTES } from "./envelope";
import { VaultError } from "./errors";
import {
  normalizePassphrase,
  passphraseLength,
  VAULT_MIN_PASSPHRASE_LENGTH,
  VAULT_SALT_BYTES,
  VAULT_SCRYPT_PARAMS,
} from "./keyring";
import type { ScryptParams, VaultCryptoBackend } from "./types";

/**
 * Passphrase-encrypted backup files (MOB-SEC-10, owner decision "optional
 * passphrase", 2026-11-30). Same primitives as the vault's sync passphrase
 * (`keyring.ts`): scrypt (N=2^15, r=8, p=1, 16-byte random salt per file) over
 * the NFKC passphrase, then AES-256-GCM with a 12-byte random nonce, through
 * the platform backend (`react-native-quick-crypto` on iOS / Android / TV,
 * WebCrypto + `@noble/hashes` scrypt on web). No new dependency and no
 * hand-rolled cipher.
 *
 * The scrypt output is split with HKDF-SHA256 into the AES key and a 16-byte
 * passphrase check, so a wrong passphrase ("vault-wrong-passphrase") is told
 * apart from a damaged file ("vault-corrupt": GCM authentication failed with
 * the right passphrase). The check reveals nothing an attacker could not
 * already test by trying to decrypt. Every header field (version, KDF params,
 * salt, nonce) is bound into the GCM associated data.
 *
 * The passphrase is never stored or logged; errors carry only the code.
 */

export const BACKUP_ENVELOPE_KIND = "encrypted-backup" as const;
/** Bump when the envelope changes; older apps refuse a newer version instead of misreading it. */
export const BACKUP_ENVELOPE_VERSION = 1;
const CHECK_BYTES = 16;
const GCM_TAG_BYTES = 16;

export interface EncryptedBackupEnvelope {
  app: "munib-tracker";
  kind: typeof BACKUP_ENVELOPE_KIND;
  v: number;
  kdf: { name: "scrypt"; salt: string } & ScryptParams;
  cipher: { name: "aes-256-gcm"; iv: string };
  /** Base64 HKDF-derived passphrase check (see module doc). */
  check: string;
  /** Base64 AES-256-GCM ciphertext of the plaintext backup JSON, tag appended. */
  ct: string;
}

export type EncryptedBackupDetection =
  /** Not an encrypted backup (a plaintext backup, or something else). */
  | { kind: "none" }
  | { kind: "encrypted"; envelope: EncryptedBackupEnvelope }
  /** Claims to be an encrypted backup but can't be one this app opens. */
  | { kind: "invalid"; error: "corrupt" | "unsupported_version" };

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function decodedLength(value: unknown): number | null {
  if (typeof value !== "string" || !B64_RE.test(value)) return null;
  try {
    return base64ToBytes(value).length;
  } catch {
    return null;
  }
}

/** Bounded like the vault keyring so a tampered header can't make import burn minutes / GBs. */
function isSaneScrypt(kdf: Record<string, unknown>): boolean {
  const { N, r, p } = kdf;
  return (
    Number.isInteger(N) &&
    (N as number) >= 2 ** 14 &&
    (N as number) <= 2 ** 20 &&
    ((N as number) & ((N as number) - 1)) === 0 &&
    Number.isInteger(r) &&
    (r as number) >= 1 &&
    (r as number) <= 16 &&
    Number.isInteger(p) &&
    (p as number) >= 1 &&
    (p as number) <= 4
  );
}

/** Classifies already-parsed backup JSON. Pure: no crypto runs. */
export function detectEncryptedBackup(parsed: unknown): EncryptedBackupDetection {
  if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { kind: "none" };
  }
  const e = parsed as Record<string, unknown>;
  if (e.app !== "munib-tracker" || e.kind !== BACKUP_ENVELOPE_KIND) return { kind: "none" };
  if (typeof e.v !== "number" || !Number.isInteger(e.v) || e.v < 1) {
    return { kind: "invalid", error: "corrupt" };
  }
  if (e.v > BACKUP_ENVELOPE_VERSION) return { kind: "invalid", error: "unsupported_version" };
  const kdf = e.kdf as Record<string, unknown> | null | undefined;
  const cipher = e.cipher as Record<string, unknown> | null | undefined;
  const ctLength = decodedLength(e.ct);
  const valid =
    kdf != null &&
    typeof kdf === "object" &&
    kdf.name === "scrypt" &&
    isSaneScrypt(kdf) &&
    decodedLength(kdf.salt) === VAULT_SALT_BYTES &&
    cipher != null &&
    typeof cipher === "object" &&
    cipher.name === "aes-256-gcm" &&
    decodedLength(cipher.iv) === VAULT_IV_BYTES &&
    decodedLength(e.check) === CHECK_BYTES &&
    ctLength != null &&
    ctLength > GCM_TAG_BYTES;
  if (!valid) return { kind: "invalid", error: "corrupt" };
  return { kind: "encrypted", envelope: parsed as EncryptedBackupEnvelope };
}

function headerAad(
  v: number,
  params: ScryptParams,
  salt: string,
  iv: string,
  check: string,
): Uint8Array {
  return utf8Encode(
    `munib-backup:v${v}:scrypt:${params.N}:${params.r}:${params.p}:${salt}:aes-256-gcm:${iv}:${check}`,
  );
}

async function deriveKeys(
  backend: VaultCryptoBackend,
  passphrase: string,
  salt: Uint8Array,
  params: ScryptParams,
): Promise<{ key: Uint8Array; check: Uint8Array }> {
  const master = await backend.scrypt(
    utf8Encode(normalizePassphrase(passphrase)),
    salt,
    params,
    VAULT_KEY_BYTES,
  );
  try {
    return {
      key: hkdf(sha256, master, salt, utf8Encode("munib-backup:v1:aes-key"), VAULT_KEY_BYTES),
      check: hkdf(sha256, master, salt, utf8Encode("munib-backup:v1:check"), CHECK_BYTES),
    };
  } finally {
    wipeBytes(master);
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/** `TextEncoder` / `TextDecoder` when the runtime has them (fast for MB-sized backups). */
function encodeText(value: string): Uint8Array {
  try {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(value);
  } catch {
    // fall through to the portable encoder
  }
  return utf8Encode(value);
}

function decodeText(bytes: Uint8Array): string {
  let decoder: TextDecoder | null = null;
  try {
    if (typeof TextDecoder !== "undefined") decoder = new TextDecoder("utf-8", { fatal: true });
  } catch {
    decoder = null; // a runtime without the `fatal` option
  }
  // Both reject malformed UTF-8 (the caller maps that to "vault-corrupt").
  return decoder ? decoder.decode(bytes) : utf8Decode(bytes);
}

/** Encrypts a plaintext backup string into a serialized {@link EncryptedBackupEnvelope}. */
export async function encryptBackupText(
  plaintext: string,
  passphrase: string,
  backend: VaultCryptoBackend = vaultCrypto,
): Promise<string> {
  if (passphraseLength(passphrase) < VAULT_MIN_PASSPHRASE_LENGTH) {
    throw new VaultError("vault-weak-passphrase");
  }
  const params = { ...VAULT_SCRYPT_PARAMS };
  const saltBytes = backend.randomBytes(VAULT_SALT_BYTES);
  const ivBytes = backend.randomBytes(VAULT_IV_BYTES);
  const { key, check } = await deriveKeys(backend, passphrase, saltBytes, params);
  try {
    const salt = bytesToBase64(saltBytes);
    const iv = bytesToBase64(ivBytes);
    const checkB64 = bytesToBase64(check);
    const ct = await backend.aesGcmEncrypt(
      key,
      ivBytes,
      encodeText(plaintext),
      headerAad(BACKUP_ENVELOPE_VERSION, params, salt, iv, checkB64),
    );
    const envelope: EncryptedBackupEnvelope = {
      app: "munib-tracker",
      kind: BACKUP_ENVELOPE_KIND,
      v: BACKUP_ENVELOPE_VERSION,
      kdf: { name: "scrypt", ...params, salt },
      cipher: { name: "aes-256-gcm", iv },
      check: checkB64,
      ct: bytesToBase64(ct),
    };
    return JSON.stringify(envelope);
  } finally {
    wipeBytes(key);
    wipeBytes(check);
  }
}

/**
 * Decrypts an envelope from {@link detectEncryptedBackup} back to the plaintext
 * backup string. Throws `VaultError`: `vault-wrong-passphrase` (passphrase check
 * failed) or `vault-corrupt` (the ciphertext / header was altered or truncated).
 */
export async function decryptBackupEnvelope(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
  backend: VaultCryptoBackend = vaultCrypto,
): Promise<string> {
  const params: ScryptParams = { N: envelope.kdf.N, r: envelope.kdf.r, p: envelope.kdf.p };
  const { key, check } = await deriveKeys(
    backend,
    passphrase,
    base64ToBytes(envelope.kdf.salt),
    params,
  );
  try {
    if (!sameBytes(check, base64ToBytes(envelope.check))) {
      throw new VaultError("vault-wrong-passphrase");
    }
    let plain: Uint8Array;
    try {
      plain = await backend.aesGcmDecrypt(
        key,
        base64ToBytes(envelope.cipher.iv),
        base64ToBytes(envelope.ct),
        headerAad(envelope.v, params, envelope.kdf.salt, envelope.cipher.iv, envelope.check),
      );
    } catch {
      throw new VaultError("vault-corrupt");
    }
    try {
      return decodeText(plain);
    } catch {
      throw new VaultError("vault-corrupt");
    } finally {
      wipeBytes(plain);
    }
  } finally {
    wipeBytes(key);
    wipeBytes(check);
  }
}
