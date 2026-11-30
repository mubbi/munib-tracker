import AsyncStorage from "@react-native-async-storage/async-storage";

import type { StoredSession } from "@/auth/session-store";
import { DB_KEYS } from "@/db/keys";
import { readJSON } from "@/db/store";

/**
 * Device handoff (D47, amended 2026-11-30 — "always start fresh"): the local
 * data on this device belongs to exactly one account, recorded here. When a
 * *different* account signs in, the previous owner's local data is wiped
 * (the same `wipeLocalDeviceData()` as "Reset app data") before anything can
 * push it, then the new account's data is pulled. Data never flows into an
 * account other than the one it was created under — except the guest-first
 * upgrade, where linking keeps the guest's user id (`POST /auth/link` upgrades
 * the guest row in place), so the owner is unchanged.
 *
 * The marker deliberately lives OUTSIDE `DB_KEYS`, so `resetDatabase()` never
 * clears it: the owner only moves to the new account *after* the wipe has
 * finished. A crash mid-wipe therefore leaves the old owner in place, and the
 * next launch (or the next sync) sees the mismatch and wipes again before any
 * push. Remote resets and "Reset app data" keep the owner (same account).
 */
export const LOCAL_DATA_OWNER_KEY = "munib.localDataOwner";

export type LocalDataOwner = {
  v: 1;
  /**
   * The account (`userId`) the device's local data belongs to. `null` after
   * the owning account was deleted: the data is unclaimed and the next guest
   * session takes it over.
   */
  userId: string | null;
  /**
   * `guest`: the data was only ever used under guest sessions. A guest id can
   * change on the same device (e.g. after an account signed out, `POST
   * /auth/guest` mints a new guest row), so guest-owned data follows the
   * current guest. `user`: the data belongs to a signed-in account and stays
   * parked under it while a guest session is active.
   */
  kind: "guest" | "user";
  /** A handoff wipe ran and the person hasn't been told yet (one-time notice). */
  notice?: true;
};

/**
 * - `kept`: the session's account already owns the local data.
 * - `claimed`: the data had no account-bound owner and the session took it.
 * - `wiped`: another account's data was erased, then the session took over.
 */
export type LocalDataOwnerOutcome = "kept" | "claimed" | "wiped";

type OwnerSession = Pick<StoredSession, "userId" | "accountType">;

function isOwner(value: unknown): value is LocalDataOwner {
  if (value == null || typeof value !== "object") return false;
  const owner = value as LocalDataOwner;
  return (
    owner.v === 1 &&
    (owner.userId === null || (typeof owner.userId === "string" && owner.userId.length > 0)) &&
    (owner.kind === "guest" || owner.kind === "user")
  );
}

/** The stored owner, or `null` when there is none (fresh or pre-handoff install) or it's unreadable. */
export async function readLocalDataOwner(): Promise<LocalDataOwner | null> {
  try {
    const raw = await AsyncStorage.getItem(LOCAL_DATA_OWNER_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isOwner(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Throws when storage refuses the write — callers must not proceed as if the owner moved. */
async function writeOwner(owner: LocalDataOwner): Promise<void> {
  await AsyncStorage.setItem(LOCAL_DATA_OWNER_KEY, JSON.stringify(owner));
}

/**
 * Installs from before the owner marker: the sync cursors name the account
 * that last synced this data (`syncMetadata.accountId`); otherwise the current
 * session is taken as the owner (nothing ever left the device).
 */
async function adoptLegacyOwner(session: OwnerSession): Promise<LocalDataOwner> {
  const meta = await readJSON<{ accountId?: unknown }>(DB_KEYS.syncMetadata, {});
  if (typeof meta.accountId === "string" && meta.accountId.length > 0) {
    return { v: 1, userId: meta.accountId, kind: "user" };
  }
  return { v: 1, userId: session.userId, kind: session.accountType };
}

export type WipeLocalData = () => Promise<void>;

const defaultWipe: WipeLocalData = async () => {
  // Lazy: the wipe pulls in every store; keep it off the auth provider's boot graph.
  const { wipeLocalDeviceData } = await import("@/lib/wipe-local-data");
  await wipeLocalDeviceData();
};

/**
 * Every owner read-modify-write runs in this queue, so a sync that starts while
 * a handoff wipe is still running waits for it (and then sees the new owner)
 * instead of pushing half-wiped data.
 */
let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function reconcileNow(
  session: OwnerSession,
  wipe: WipeLocalData,
): Promise<LocalDataOwnerOutcome> {
  let owner = await readLocalDataOwner();
  if (!owner) {
    owner = await adoptLegacyOwner(session);
    await writeOwner(owner);
    if (owner.userId === session.userId) return "claimed";
  }

  if (owner.userId === session.userId) {
    // Guest-first upgrade: the linked account keeps the guest's id.
    if (session.accountType === "user" && owner.kind !== "user") {
      await writeOwner({ ...owner, kind: "user" });
    }
    return "kept";
  }

  if (session.accountType === "guest") {
    // Guests never sync. Guest-only (or released) data follows the current
    // guest; an account's data stays parked under that account until it (or
    // someone else) signs in.
    if (owner.kind === "guest" || owner.userId === null) {
      await writeOwner({ v: 1, userId: session.userId, kind: "guest" });
      return "claimed";
    }
    return "kept";
  }

  if (owner.userId === null) {
    // Released by an account deletion and no guest has claimed it yet.
    await writeOwner({ v: 1, userId: session.userId, kind: "user" });
    return "claimed";
  }

  // A different account: erase the previous owner's data first. The owner moves
  // only after the wipe resolved, so a crash in between repeats the wipe.
  await wipe();
  await writeOwner({ v: 1, userId: session.userId, kind: "user", notice: true });
  return "wiped";
}

/**
 * Makes sure the local data belongs to `session`'s account, wiping another
 * account's data first (see {@link LocalDataOwner}). Call it after a session is
 * persisted and before it is exposed to the UI or used for any sync push.
 * Rejects when the wipe or the owner write fails — the caller must then not
 * sync with this session.
 */
export function reconcileLocalDataOwner(
  session: OwnerSession,
  wipe: WipeLocalData = defaultWipe,
): Promise<LocalDataOwnerOutcome> {
  return serialized(() => reconcileNow(session, wipe));
}

/**
 * Read-only guard for push paths that bypass the full sync (the debounced
 * preferences push): true only when `session`'s account owns the local data.
 * Waits for an in-flight handoff.
 */
export function localDataBelongsTo(session: OwnerSession): Promise<boolean> {
  return serialized(async () => {
    // No marker yet (an install from before it): the same rule the first
    // reconcile will apply, without writing anything.
    const owner = (await readLocalDataOwner()) ?? (await adoptLegacyOwner(session));
    return owner.userId === session.userId;
  });
}

/**
 * The owning account was deleted: its local data (wiped right after by the
 * delete flow) is no longer bound to any account, so the next guest session can
 * claim the device and later upgrade it with its own first sign-in.
 */
export function releaseLocalDataOwner(): Promise<void> {
  return serialized(() => writeOwner({ v: 1, userId: null, kind: "guest" }));
}

/** True when a handoff wipe happened and the one-time notice is still owed. */
export async function hasPendingHandoffNotice(): Promise<boolean> {
  return (await readLocalDataOwner())?.notice === true;
}

/** The one-time handoff notice was shown. */
export function acknowledgeHandoffNotice(): Promise<void> {
  return serialized(async () => {
    const owner = await readLocalDataOwner();
    if (!owner?.notice) return;
    const { notice: _shown, ...rest } = owner;
    await writeOwner(rest);
  });
}

/** Jest-only: drop a queue left behind by a failed test. */
export function __resetLocalDataOwnerQueueForTests(): void {
  queue = Promise.resolve();
}
