/**
 * Operation log for the make-up counters (D78): the five/six Qaza Salah
 * counters and the fasting-debt ("roza") counter.
 *
 * The counters used to sync as absolute numbers with last-write-wins, so two
 * devices changing the same counter while apart kept only the later number
 * (MOB-Q-8). Now every change is an operation, the log is what syncs, and the
 * numbers shown are derived from it, the same way on every device.
 *
 * Rule ("set wins, later ops apply"):
 * - A manual set / reset replaces the counter as of its time. The latest set
 *   wins (by `at`, then id).
 * - Adds and completions stamped after that set apply on top, in time order.
 * - Operations stamped before the winning set are discarded.
 *
 * This file is pure (no storage): types, the replay, the merge of two logs and
 * the fold that keeps the log bounded. Storage and the writers live in
 * `db/repositories/qaza-repository.ts`.
 *
 * Privacy (D46): an operation says which counter changed, by how much and
 * when. A day-linked *Salah* debt operation also names the Salah and the day,
 * which the synced Salah log already carries. No operation holds a reason
 * (excused period, illness, travel), a note or a location.
 *
 * The fasting counter is stricter (D78, amended): which Ramadan days a person
 * has to make up includes excused days, so a fasting operation never carries a
 * day, in a field or in its id. The link between a day and the operation that
 * counted it is a "claim" that lives in a local store and syncs only inside
 * the encrypted vault (`lib/private-sync/fasting-debt-mirror.ts`). When two
 * devices counted the same day, the claims meet through the vault and all but
 * one of the operations are voided here ({@link planFastingClaimVoids}); the
 * void names the other operation's id, never the day.
 */

export type QazaCounterKey = string;

/** The fasting-debt counter's key (the Salah counters use their prayer id). */
export const ROZA_KEY = "roza";

export interface QazaOp {
  /** Unique; deterministic for day-linked debt, legacy sets and fold baselines. */
  id: string;
  /** Which counter: a Qaza prayer id or {@link ROZA_KEY}. */
  key: QazaCounterKey;
  /**
   * - `add`: `amount` more (or, negative, fewer) owed.
   * - `done`: `amount` made up (owed → completed); negative takes it back.
   * - `set`: the counter is exactly `remaining` / `completed` as of `at`.
   */
  kind: "add" | "done" | "set";
  amount?: number;
  remaining?: number;
  completed?: number;
  /** `set` on the fasting counter: the user's estimate of fasts missed. */
  estimatedMissed?: number;
  /** A negative `done` that restores the debt even when nothing is completed. */
  force?: true;
  /**
   * The id of an operation of the same counter that must not count (whenever
   * either was made): the duplicate of a fast two devices both added.
   */
  voids?: string;
  /** Day-linked Salah debt: the local day (`YYYY-MM-DD`) of the Salah. Never on the fasting counter. */
  date?: string;
  /** When it happened (the device's clock, ISO). */
  at: string;
  /** Random per-install id of the device that made it (never the guest credential). */
  deviceId: string;
  /** A `set` written by {@link foldQazaOps}: everything before `at`, summed up. */
  fold?: true;
}

export interface QazaOpLog {
  v: 1;
  ops: QazaOp[];
  /** Operations before this moment were folded into baselines; older ones are dropped. */
  foldedBefore?: string;
}

export interface QazaCounterState {
  remaining: number;
  completed: number;
  estimatedMissed?: number;
  /** `at` of the last operation that counted, `undefined` for an untouched counter. */
  updatedAt?: string;
}

/** Operations younger than this are kept as they are. */
export const QAZA_OPS_FOLD_AFTER_MS = 90 * 24 * 60 * 60 * 1000;
/** Above this many operations the fold reaches further forward (keeps the synced blob small). */
export const QAZA_OPS_MAX = 2_000;
const QAZA_OPS_KEEP_WHEN_FULL = 1_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `deviceId` of a fold baseline: no device's own, so identical folds are identical operations. */
const FOLD_DEVICE_ID = "fold";

const count = (value: unknown): number => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
};

const signed = (value: unknown): number => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

function isOp(value: unknown): value is QazaOp {
  if (value === null || typeof value !== "object") return false;
  const op = value as Partial<QazaOp>;
  return (
    typeof op.id === "string" &&
    typeof op.key === "string" &&
    (op.kind === "add" || op.kind === "done" || op.kind === "set") &&
    typeof op.at === "string" &&
    !Number.isNaN(Date.parse(op.at))
  );
}

/** A stored / pulled value as a log; anything malformed is dropped, never thrown on. */
export function toQazaOpLog(value: unknown): QazaOpLog {
  if (value === null || typeof value !== "object") return { v: 1, ops: [] };
  const raw = value as { ops?: unknown; foldedBefore?: unknown };
  const ops = Array.isArray(raw.ops) ? raw.ops.filter(isOp) : [];
  return typeof raw.foldedBefore === "string" && !Number.isNaN(Date.parse(raw.foldedBefore))
    ? { v: 1, ops, foldedBefore: raw.foldedBefore }
    : { v: 1, ops };
}

export function isEmptyQazaOpLog(value: unknown): boolean {
  return toQazaOpLog(value).ops.length === 0;
}

/** The later of two ISO timestamps (they compare as text). */
function laterOf(a: string, b: string): string {
  if (a > b) return a;
  return b;
}

/** Time order, id as the tie-break: the one order every device replays in. */
function byTime(a: QazaOp, b: QazaOp): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

const canonical = (op: QazaOp): string =>
  JSON.stringify(Object.fromEntries(Object.entries(op).sort(([a], [b]) => (a < b ? -1 : 1))));

/**
 * Applies the rule to one counter's operations. `voided` (default: the ids the
 * operations themselves void) lists operations that are skipped.
 */
function replay(ops: QazaOp[], voided: ReadonlySet<string> = voidedIds(ops)): QazaCounterState {
  const ordered = ops.filter((op) => !voided.has(op.id)).sort(byTime);
  let start = -1;
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    if (ordered[index]?.kind === "set") {
      start = index;
      break;
    }
  }
  const winner = start >= 0 ? ordered[start] : undefined;
  let remaining = count(winner?.remaining);
  let completed = count(winner?.completed);
  for (const op of ordered.slice(start + 1)) {
    const amount = signed(op.amount);
    if (op.kind === "add") {
      remaining = Math.max(0, remaining + amount);
    } else if (amount >= 0) {
      const step = Math.min(amount, remaining);
      remaining -= step;
      completed += step;
    } else {
      const step = Math.min(-amount, completed);
      completed -= step;
      remaining += op.force ? -amount : step;
    }
  }
  const last = ordered.at(-1);
  return {
    remaining,
    completed,
    ...(winner?.estimatedMissed != null ? { estimatedMissed: count(winner.estimatedMissed) } : {}),
    ...(last ? { updatedAt: last.at } : {}),
  };
}

function voidedIds(ops: QazaOp[]): Set<string> {
  const voided = new Set<string>();
  for (const op of ops) if (typeof op.voids === "string") voided.add(op.voids);
  return voided;
}

function groupByKey(ops: QazaOp[]): Map<QazaCounterKey, QazaOp[]> {
  const groups = new Map<QazaCounterKey, QazaOp[]>();
  for (const op of ops) {
    const group = groups.get(op.key);
    if (group) group.push(op);
    else groups.set(op.key, [op]);
  }
  return groups;
}

/** The value of every counter the log mentions. */
export function deriveQazaCounters(log: QazaOpLog): Record<QazaCounterKey, QazaCounterState> {
  const out: Record<QazaCounterKey, QazaCounterState> = {};
  for (const [key, ops] of groupByKey(log.ops)) out[key] = replay(ops);
  return out;
}

/** The value of one counter (zeros, no `updatedAt`, when the log never mentions it). */
export function deriveQazaCounter(log: QazaOpLog, key: QazaCounterKey): QazaCounterState {
  return replay(log.ops.filter((op) => op.key === key));
}

/**
 * A timestamp for a new local operation: now, but after everything already in
 * the log. The person acts on the numbers they see, so what they do now must
 * come after every operation that produced those numbers, even one stamped by
 * a device whose clock runs ahead.
 */
export function nextQazaOpTime(log: QazaOpLog, nowMs: number): string {
  let latest = 0;
  for (const op of log.ops) latest = Math.max(latest, Date.parse(op.at));
  return new Date(Math.max(nowMs, latest + 1)).toISOString();
}

/**
 * Id of the next day-linked debt change for `key` on `date`: the n-th change of
 * that day's debt, with its direction. Two devices that record the same change
 * (both note that Fajr was missed on the 3rd) produce the same id, so the merged
 * log holds it once.
 */
export function dayDebtOpId(
  log: QazaOpLog,
  key: QazaCounterKey,
  date: string,
  amount: number,
): string {
  const prefix = `day::${key}::${date}::`;
  const seen = log.ops.filter((op) => op.id.startsWith(prefix)).length;
  return `${prefix}${seen + 1}::${amount >= 0 ? "add" : "remove"}`;
}

/** The fasting counter never links an operation to a day in the plaintext log. */
export function isDatedFastingOp(op: QazaOp): boolean {
  return op.key === ROZA_KEY && (op.date !== undefined || op.id.startsWith(`day::${ROZA_KEY}::`));
}

/** A fasting day and the operation that counted it. Private: kept locally and in the vault only. */
export interface FastingDayClaim {
  /** The day whose fast is owed (`YYYY-MM-DD`). */
  date: string;
  /** Id of the `add` operation in the log that counted it. */
  op: string;
  /** That operation's time. */
  at: string;
}

export function fastingDayClaimId(claim: Pick<FastingDayClaim, "date" | "op">): string {
  return `${claim.date}|${claim.op}`;
}

/** Id of the operation that voids `opId` (the same on every device). */
export function voidOpId(opId: string): string {
  return `void::${opId}`;
}

/**
 * The operations to void so each claimed day counts once: of a day's claims the
 * latest operation stays (so an add made after a manual set still applies) and
 * the others are voided. Returns only ids not voided in `log` yet.
 *
 * Devices may know different subsets of the claims for a while. A device only
 * ever voids an operation that is not the latest of what it knows, so the
 * latest of the full set is never voided, and every other one is voided by
 * whichever device sees it next to a later one.
 */
export function planFastingClaimVoids(
  claims: readonly FastingDayClaim[],
  log: QazaOpLog,
): string[] {
  const latest = new Map<string, FastingDayClaim>();
  const isLater = (a: FastingDayClaim, b: FastingDayClaim) =>
    a.at !== b.at ? a.at > b.at : a.op > b.op;
  for (const claim of claims) {
    const known = latest.get(claim.date);
    if (!known || isLater(claim, known)) latest.set(claim.date, claim);
  }
  const voided = voidedIds(log.ops);
  const out = new Set<string>();
  for (const claim of claims) {
    if (latest.get(claim.date)?.op !== claim.op && !voided.has(claim.op)) out.add(claim.op);
  }
  return [...out].sort();
}

/** Id of the `set` that stands for an absolute number written by a build without the log. */
export function legacySetOpId(key: QazaCounterKey, updatedAt: string): string {
  return `legacy::${key}::${updatedAt}`;
}

function dedupe(ops: QazaOp[]): QazaOp[] {
  const byId = new Map<string, QazaOp>();
  for (const op of ops) {
    const known = byId.get(op.id);
    if (!known) {
      byId.set(op.id, op);
      continue;
    }
    // The same id from two devices (a deterministic id): keep one, the same one everywhere.
    const newer = op.at !== known.at ? op.at > known.at : canonical(op) > canonical(known);
    if (newer) byId.set(op.id, op);
  }
  return [...byId.values()];
}

/**
 * Replaces the operations before a horizon with one baseline `set` per counter
 * holding their result, so the log (and the synced record) stays bounded.
 *
 * Two devices fold on their own and still converge:
 * - the baseline of a counter has one fixed id, so a merged log keeps a single
 *   baseline per counter, the one with the later horizon;
 * - a baseline is itself a `set`, stamped with the time of the last operation
 *   it sums up, so the replay needs no special case and two devices folding
 *   the same operations write the very same baseline;
 * - adds and completions older than the log's horizon are dropped on merge,
 *   because the baseline already accounts for them.
 * The cost: an operation that reaches a device only after that device folded
 * past it (a device offline for more than the horizon) is lost.
 */
export function foldQazaOps(log: QazaOpLog, nowMs: number): QazaOpLog {
  const dayStart = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;
  let horizonMs = dayStart(nowMs - QAZA_OPS_FOLD_AFTER_MS);
  if (log.ops.length > QAZA_OPS_MAX) {
    const ordered = [...log.ops].sort(byTime);
    const firstKept = ordered[ordered.length - QAZA_OPS_KEEP_WHEN_FULL];
    if (firstKept) horizonMs = Math.max(horizonMs, dayStart(Date.parse(firstKept.at)) + DAY_MS);
  }
  const horizon = new Date(horizonMs).toISOString();
  const foldedBefore = log.foldedBefore && log.foldedBefore > horizon ? log.foldedBefore : horizon;

  const kept: QazaOp[] = [];
  let changed = false;
  for (const [key, ops] of groupByKey(log.ops)) {
    const old = ops.filter((op) => op.at < horizon);
    // Nothing to sum up: no old operation, or a single set (a baseline from an
    // earlier fold, or a lone manual set), which already is its own result.
    if (old.length === 0 || (old.length === 1 && old[0]?.kind === "set")) {
      kept.push(...ops);
      continue;
    }
    changed = true;
    // A void made after the horizon still cancels the old operation it names.
    const state = replay(old, voidedIds(ops));
    kept.push(
      {
        id: `fold::${key}`,
        key,
        kind: "set",
        remaining: state.remaining,
        completed: state.completed,
        ...(state.estimatedMissed != null ? { estimatedMissed: state.estimatedMissed } : {}),
        // The time of the last operation it sums up: the same on every device
        // that folds the same operations, and before every kept operation.
        at: old.reduce((latest, op) => laterOf(latest, op.at), ""),
        deviceId: FOLD_DEVICE_ID,
        fold: true,
      },
      ...ops.filter((op) => op.at >= horizon),
    );
  }
  if (!changed) return log;
  return { v: 1, ops: kept.sort(byTime), foldedBefore };
}

/**
 * Merges two logs: the union of their operations (one per id), without the
 * ones a fold on either side already summed up. Commutative, associative and
 * idempotent, so devices converge whatever order they sync in.
 */
export function mergeQazaOpLogs(local: unknown, remote: unknown): QazaOpLog {
  const a = toQazaOpLog(local);
  const b = toQazaOpLog(remote);
  const foldedBefore =
    a.foldedBefore && b.foldedBefore
      ? laterOf(a.foldedBefore, b.foldedBefore)
      : (a.foldedBefore ?? b.foldedBefore);
  const ops = dedupe([...a.ops, ...b.ops])
    // Old sets stay (the latest still decides); old adds / completions are in a baseline.
    .filter((op) => op.kind === "set" || !foldedBefore || op.at >= foldedBefore)
    .sort(byTime);
  return foldedBefore ? { v: 1, ops, foldedBefore } : { v: 1, ops };
}
