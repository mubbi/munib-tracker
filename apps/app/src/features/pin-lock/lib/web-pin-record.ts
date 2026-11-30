/**
 * App Lock on web: one PIN record per browser profile, encrypted at rest.
 *
 * Native keeps the PIN hash and lockout state in SecureStore. A browser has no
 * equivalent and plain `localStorage` is readable by any script on the origin,
 * so the record is sealed with the device key (`lib/storage/device-key`: a
 * non-extractable WebCrypto key in IndexedDB) under the AAD context
 * {@link PIN_RECORD_CONTEXT}; only the sealed envelope is stored.
 *
 * The record exists only while App Lock is set up (turning it off removes it),
 * so an envelope that can't be opened any more (site data partly cleared, the
 * key gone) means "App Lock was on": the provider fails closed and offers the
 * reset, never silently unlocking. "Can't decide right now" leaves the stored
 * envelope untouched.
 *
 * Several tabs can be open at once:
 * - Every read-modify-write runs under the Web Locks API (`navigator.locks`),
 *   so two tabs typing wrong PINs can't lose a failed attempt or shorten a
 *   lockout. Browsers without Web Locks run the update unguarded.
 * - Changes are announced on a `BroadcastChannel`: a lock / unlock in one tab
 *   applies to the others, and a changed record is re-read there.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import {
  decryptLocal,
  encryptLocal,
  getDeviceKeyState,
  isLocalEnvelope,
} from "@/lib/storage/device-key";

export type WebPinRecord = {
  /** `pin-crypto` hash (`PIN4:…`), or null when no PIN is stored. */
  hash: string | null;
  enabled: boolean;
  failedAttempts: number;
  /** Epoch ms until which unlocking is refused, or null. */
  lockoutUntil: number | null;
  /** Relock delay after the tab is hidden (same values as native), or null for the default. */
  lockTimeoutMs: number | null;
};

/** Where the sealed envelope lives (`localStorage` on web; cleared by Reset app data). */
export const WEB_PIN_RECORD_KEY = "munib.pinLock.record.v1";
/** AES-GCM additional data: the envelope only opens as a PIN record. */
export const PIN_RECORD_CONTEXT = "app-lock:pin";
const LOCK_NAME = "munib-pin-lock-record";
export const PIN_LOCK_CHANNEL = "munib-pin-lock";

export const EMPTY_WEB_PIN_RECORD: WebPinRecord = {
  hash: null,
  enabled: false,
  failedAttempts: 0,
  lockoutUntil: null,
  lockTimeoutMs: null,
};

export type WebPinRecordRead =
  /** Readable (an empty record when nothing is stored). */
  | { kind: "ok"; record: WebPinRecord; stored: boolean }
  /** Stored, but this browser can never open it again (the key is gone). */
  | { kind: "unreadable" }
  /** Can't be decided right now (key store busy / session key): try later. */
  | { kind: "unavailable" };

/** True when this runtime can seal a web PIN record (web with WebCrypto). */
export function isWebPinRecordAvailable(): boolean {
  if (Platform.OS !== "web") return false;
  const subtle = (globalThis as { crypto?: { subtle?: unknown } }).crypto?.subtle;
  return subtle != null;
}

/**
 * `session` = private browsing without IndexedDB: the key lives only for this
 * page, so a PIN set now could never be read after a reload. App Lock is not
 * offered then (see the settings screen).
 */
export async function isWebPinRecordSessionOnly(): Promise<boolean> {
  if (!isWebPinRecordAvailable()) return false;
  try {
    return (await getDeviceKeyState()) === "session";
  } catch {
    return false;
  }
}

function parseRecord(raw: string): WebPinRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...EMPTY_WEB_PIN_RECORD };
  }
  if (typeof parsed !== "object" || parsed === null) return { ...EMPTY_WEB_PIN_RECORD };
  const r = parsed as Partial<WebPinRecord>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    hash: typeof r.hash === "string" && r.hash.length > 0 ? r.hash : null,
    enabled: r.enabled === true,
    failedAttempts: Math.max(0, Math.floor(num(r.failedAttempts) ?? 0)),
    lockoutUntil: num(r.lockoutUntil),
    lockTimeoutMs: num(r.lockTimeoutMs),
  };
}

async function readState(): Promise<WebPinRecordRead> {
  const raw = await AsyncStorage.getItem(WEB_PIN_RECORD_KEY);
  if (raw == null) return { kind: "ok", record: { ...EMPTY_WEB_PIN_RECORD }, stored: false };
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    return { kind: "unreadable" };
  }
  if (!isLocalEnvelope(envelope)) return { kind: "unreadable" };
  let plain: string | null;
  try {
    plain = await decryptLocal(PIN_RECORD_CONTEXT, envelope);
  } catch {
    // `DeviceKeyUnavailableError` (or a key-store hiccup): undecided, keep the envelope.
    return { kind: "unavailable" };
  }
  if (plain == null) return { kind: "unreadable" };
  return { kind: "ok", record: parseRecord(plain), stored: true };
}

/** The stored record, with whether it can be read here. */
export async function readWebPinRecordState(): Promise<WebPinRecordRead> {
  if (!isWebPinRecordAvailable()) {
    return { kind: "ok", record: { ...EMPTY_WEB_PIN_RECORD }, stored: false };
  }
  return readState();
}

/** The readable record, or an empty one (unreadable / unavailable read as "no PIN"). */
export async function readWebPinRecord(): Promise<WebPinRecord> {
  const state = await readWebPinRecordState();
  return state.kind === "ok" ? state.record : { ...EMPTY_WEB_PIN_RECORD };
}

type LockManagerLike = {
  request: <T>(name: string, callback: () => Promise<T>) => Promise<T>;
};

function lockManager(): LockManagerLike | null {
  const nav = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator;
  return nav?.locks && typeof nav.locks.request === "function" ? nav.locks : null;
}

/** Runs `task` while holding the cross-tab record lock (when the browser has one). */
async function withRecordLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = lockManager();
  return locks ? locks.request(LOCK_NAME, task) : task();
}

/** Thrown instead of overwriting a record this browser can't read right now. */
export class WebPinRecordUnreadableError extends Error {
  constructor() {
    super("The web PIN record can't be read; not overwriting it");
    this.name = "WebPinRecordUnreadableError";
  }
}

/**
 * Atomically read → change → seal → write the record (cross-tab safe), then
 * tell the other tabs. Returns the record as written. Never overwrites a record
 * it can't read (throws {@link WebPinRecordUnreadableError}).
 */
export async function updateWebPinRecord(
  change: (current: WebPinRecord) => WebPinRecord,
): Promise<WebPinRecord> {
  if (!isWebPinRecordAvailable()) throw new Error("Web PIN record unavailable");
  const next = await withRecordLock(async () => {
    const state = await readState();
    if (state.kind !== "ok") throw new WebPinRecordUnreadableError();
    const updated = change(state.record);
    const envelope = await encryptLocal(PIN_RECORD_CONTEXT, JSON.stringify(updated));
    await AsyncStorage.setItem(WEB_PIN_RECORD_KEY, JSON.stringify(envelope));
    return updated;
  });
  postPinLockMessage({ type: "record" });
  return next;
}

/** Removes the record (App Lock off / reset), then tells the other tabs. */
export async function clearWebPinRecord(): Promise<void> {
  if (Platform.OS !== "web") return;
  await withRecordLock(() => AsyncStorage.removeItem(WEB_PIN_RECORD_KEY));
  postPinLockMessage({ type: "record" });
}

// ── Cross-tab messages ──────────────────────────────────────────────────────

export type PinLockMessage = { type: "locked" } | { type: "unlocked" } | { type: "record" };

type ChannelLike = {
  postMessage: (message: unknown) => void;
  close: () => void;
  onmessage: ((event: { data: unknown }) => void) | null;
};

/**
 * One channel per tab, used to both send and receive: a `BroadcastChannel`
 * never delivers a message to the instance that posted it, so a tab doesn't
 * hear its own lock / unlock.
 */
let channel: ChannelLike | null | undefined;
const listeners = new Set<(message: PinLockMessage) => void>();

function sharedChannel(): ChannelLike | null {
  if (channel !== undefined) return channel;
  const Ctor = (globalThis as { BroadcastChannel?: new (name: string) => ChannelLike })
    .BroadcastChannel;
  if (typeof Ctor !== "function") {
    channel = null;
    return channel;
  }
  try {
    channel = new Ctor(PIN_LOCK_CHANNEL);
  } catch {
    channel = null;
    return channel;
  }
  channel.onmessage = (event) => {
    if (!isPinLockMessage(event.data)) return;
    for (const listener of [...listeners]) listener(event.data);
  };
  return channel;
}

function isPinLockMessage(data: unknown): data is PinLockMessage {
  if (typeof data !== "object" || data === null) return false;
  const type = (data as { type?: unknown }).type;
  return type === "locked" || type === "unlocked" || type === "record";
}

/** Tells the other tabs. */
export function postPinLockMessage(message: PinLockMessage): void {
  sharedChannel()?.postMessage(message);
}

/** Listens for the other tabs' messages; returns the unsubscribe. */
export function subscribePinLockMessages(listener: (message: PinLockMessage) => void): () => void {
  if (!sharedChannel()) return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** @internal Tests: drop the cached channel (e.g. after swapping `BroadcastChannel`). */
export function resetPinLockChannelForTests(): void {
  channel?.close();
  channel = undefined;
  listeners.clear();
}
