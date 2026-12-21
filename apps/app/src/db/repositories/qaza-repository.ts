import { QAZA_PRAYERS } from "@munib-tracker/shared/constants";
import type {
  QazaCounter,
  QazaDailyPlan,
  QazaDailyProgress,
  QazaPrayer,
  QazaRozaCounter,
  QazaSchedule,
} from "@munib-tracker/shared/types";
import { getLocalDateString } from "@munib-tracker/shared/utils";

import {
  dayDebtOpId,
  deriveQazaCounters,
  type FastingDayClaim,
  fastingDayClaimId,
  foldQazaOps,
  isDatedFastingOp,
  legacySetOpId,
  nextQazaOpTime,
  planFastingClaimVoids,
  type QazaCounterState,
  type QazaOp,
  type QazaOpLog,
  ROZA_KEY,
  toQazaOpLog,
  voidOpId,
} from "@/sync/qaza-ops";

import { DB_KEYS } from "../keys";
import { readJSON, readJSONStrict, updateJSON, withKeyLock, writeJSON } from "../store";

type CounterMap = Record<QazaPrayer, QazaCounter>;

const EMPTY_SCHEDULE: QazaSchedule = { targets: {} };

function emptyProgress(date: string): QazaDailyProgress {
  return { date, completed: {} };
}

/** The day an update just wrote — its absence means the write itself went wrong. */
function writtenProgress(map: Record<string, QazaDailyProgress>, date: string): QazaDailyProgress {
  const day = map[date];
  if (!day) throw new Error(`Qaza daily progress for ${date} was not written`);
  return day;
}

function normalizeScheduleTargets(
  targets: Partial<Record<QazaPrayer, number>>,
): Partial<Record<QazaPrayer, number>> {
  const normalized: Partial<Record<QazaPrayer, number>> = {};
  for (const prayerId of QAZA_PRAYERS) {
    const value = targets[prayerId];
    if (value == null) continue;
    normalized[prayerId] = Math.max(0, Math.min(999, Math.round(value)));
  }
  return normalized;
}

function emptyCounters(): CounterMap {
  const map = {} as CounterMap;
  for (const prayerId of QAZA_PRAYERS) {
    map[prayerId] = { prayerId, remaining: 0, completed: 0 };
  }
  return map;
}

/** Coerce persisted remaining/completed to non-negative integers (guards string pollution). */
function normalizeCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.round(n));
}

function normalizeCounter(
  prayerId: QazaPrayer,
  counter: Partial<QazaCounter> | undefined,
): QazaCounter {
  return {
    prayerId,
    remaining: normalizeCount(counter?.remaining),
    completed: normalizeCount(counter?.completed),
    updatedAt: counter?.updatedAt,
  };
}

async function readCounters(options?: { strict?: boolean }): Promise<CounterMap> {
  const read = options?.strict ? readJSONStrict : readJSON;
  const stored = await read<Partial<CounterMap>>(DB_KEYS.qazaCounters, {});
  const map = emptyCounters();
  for (const prayerId of QAZA_PRAYERS) {
    map[prayerId] = normalizeCounter(prayerId, stored[prayerId]);
  }
  return map;
}

/**
 * Device-only companion of the op log (`DB_KEYS.qazaOpsLocal`): this install's
 * random id, and the counter numbers this code last wrote. If the stored
 * counters differ from that snapshot, something else wrote them (a build from
 * before the log, a restored backup) and the new numbers are adopted as a set.
 */
interface QazaOpsLocal {
  deviceId: string;
  counters: Record<string, { remaining: number; completed: number; estimatedMissed?: number }>;
}

/** A new operation before it gets its id, time and device. */
type QazaOpDraft = Omit<QazaOp, "id" | "at" | "deviceId"> & { id?: string; at?: string };

/**
 * A random id for this install, used only to tell devices apart inside the op
 * log. It is not the guest device id (a credential) and is derived from nothing.
 */
function newInstallId(): string {
  const bytes = new Uint8Array(12);
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => void } })
    .crypto;
  if (webCrypto?.getRandomValues) webCrypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readOpsLocal(): Promise<QazaOpsLocal> {
  const stored = await readJSON<Partial<QazaOpsLocal> | null>(DB_KEYS.qazaOpsLocal, null);
  return {
    deviceId: typeof stored?.deviceId === "string" ? stored.deviceId : newInstallId(),
    counters: stored?.counters && typeof stored.counters === "object" ? stored.counters : {},
  };
}

const sameNumbers = (
  a: { remaining: number; completed: number; estimatedMissed?: number } | undefined,
  b: { remaining: number; completed: number; estimatedMissed?: number },
): boolean =>
  (a?.remaining ?? 0) === b.remaining &&
  (a?.completed ?? 0) === b.completed &&
  (a?.estimatedMissed ?? null) === (b.estimatedMissed ?? null);

/**
 * `set` operations for counters whose stored numbers are not the ones this
 * code last wrote. On the first run (empty log) that is the migration: the
 * current numbers become the baseline, at their own `updatedAt`, so two
 * devices migrating still resolve like the old last-write-wins did.
 */
async function adoptExternalChanges(log: QazaOpLog, local: QazaOpsLocal): Promise<QazaOpDraft[]> {
  const firstRun = log.ops.length === 0;
  const drafts: QazaOpDraft[] = [];
  const adopt = (
    key: string,
    stored: { remaining: number; completed: number; estimatedMissed?: number; updatedAt?: string },
  ) => {
    const numbers = {
      remaining: normalizeCount(stored.remaining),
      completed: normalizeCount(stored.completed),
      ...(stored.estimatedMissed != null
        ? { estimatedMissed: normalizeCount(stored.estimatedMissed) }
        : {}),
    };
    if (sameNumbers(local.counters[key], numbers)) return;
    const at = firstRun && stored.updatedAt && !Number.isNaN(Date.parse(stored.updatedAt));
    drafts.push({
      key,
      kind: "set",
      ...numbers,
      ...(at && stored.updatedAt
        ? { id: legacySetOpId(key, stored.updatedAt), at: stored.updatedAt }
        : {}),
    });
  };
  // Strict: a failed read must not look like the counters were set to zero
  // (that would be adopted as a `set` and synced to every device).
  const counters = await readCounters({ strict: true });
  for (const prayerId of QAZA_PRAYERS) adopt(prayerId, counters[prayerId]);
  adopt(ROZA_KEY, await readJSONStrict<QazaRozaCounter>(DB_KEYS.qazaRoza, DEFAULT_ROZA));
  return drafts;
}

/** Writes the counters the log derives to (the numbers every screen reads). */
async function materialize(log: QazaOpLog, local: QazaOpsLocal): Promise<CounterMap> {
  const derived = deriveQazaCounters(log);
  const map = emptyCounters();
  const snapshot: QazaOpsLocal["counters"] = {};
  for (const prayerId of QAZA_PRAYERS) {
    const state = derived[prayerId];
    if (!state) continue;
    map[prayerId] = {
      prayerId,
      remaining: state.remaining,
      completed: state.completed,
      ...(state.updatedAt ? { updatedAt: state.updatedAt } : {}),
    };
    snapshot[prayerId] = { remaining: state.remaining, completed: state.completed };
  }
  const rozaState = derived[ROZA_KEY];
  const roza: QazaRozaCounter = rozaState
    ? {
        remaining: rozaState.remaining,
        completed: rozaState.completed,
        ...(rozaState.estimatedMissed != null
          ? { estimatedMissed: rozaState.estimatedMissed }
          : {}),
        ...(rozaState.updatedAt ? { updatedAt: rozaState.updatedAt } : {}),
      }
    : DEFAULT_ROZA;
  if (rozaState) {
    snapshot[ROZA_KEY] = {
      remaining: roza.remaining,
      completed: roza.completed,
      ...(roza.estimatedMissed != null ? { estimatedMissed: roza.estimatedMissed } : {}),
    };
  }

  // Only what changed is written, so an unchanged counter raises no sync signal.
  await withKeyLock(DB_KEYS.qazaCounters, async () => {
    const stored = await readJSON<unknown>(DB_KEYS.qazaCounters, null);
    if (JSON.stringify(stored) !== JSON.stringify(map)) {
      await writeJSON(DB_KEYS.qazaCounters, map);
    }
  });
  await withKeyLock(DB_KEYS.qazaRoza, async () => {
    const stored = await readJSON<unknown>(DB_KEYS.qazaRoza, null);
    if (JSON.stringify(stored ?? DEFAULT_ROZA) !== JSON.stringify(roza)) {
      await writeJSON(DB_KEYS.qazaRoza, roza);
    }
  });
  const nextLocal: QazaOpsLocal = { deviceId: local.deviceId, counters: snapshot };
  const storedLocal = await readJSON<unknown>(DB_KEYS.qazaOpsLocal, null);
  if (JSON.stringify(storedLocal) !== JSON.stringify(nextLocal)) {
    await writeJSON(DB_KEYS.qazaOpsLocal, nextLocal);
  }
  return map;
}

type ClaimMap = Record<string, FastingDayClaim>;

/** Adds `claims` to (or, `remove`, drops them from) the private day → operation store. */
async function updateFastingDayClaims(claims: FastingDayClaim[], remove = false): Promise<void> {
  if (claims.length === 0) return;
  await updateJSON<ClaimMap>(DB_KEYS.fastingDayClaims, {}, (current) => {
    const next = { ...current };
    for (const claim of claims) {
      if (remove) delete next[fastingDayClaimId(claim)];
      else next[fastingDayClaimId(claim)] = claim;
    }
    return next;
  });
}

/**
 * A fasting operation must not name a day in the plaintext log (D78, amended).
 * None is ever written, but one that turns up (a log from a build made before
 * the amendment) is rewritten on the spot: the day moves to the private claims
 * store and the operation gets a fresh id that says nothing about it.
 */
async function scrubDatedFastingOps(log: QazaOpLog, deviceId: string): Promise<QazaOpLog> {
  if (!log.ops.some(isDatedFastingOp)) return log;
  const claims: FastingDayClaim[] = [];
  const stamp = Date.now().toString(36);
  const ops = log.ops.map((op, index) => {
    if (!isDatedFastingOp(op)) return op;
    const { date: _date, ...rest } = op;
    const clean: QazaOp = { ...rest, id: `${deviceId}-s${stamp}-${index}` };
    const date = op.date ?? op.id.split("::")[2];
    if (date && (op.amount ?? 0) > 0) claims.push({ date, op: clean.id, at: clean.at });
    return clean;
  });
  await updateFastingDayClaims(claims);
  return { ...log, ops };
}

/**
 * The one way the counters change (D78): append operations to the log, then
 * rewrite the counters from it. `build` sees the log as it is (after adopting
 * outside changes) and returns the operations to add; none is fine, the
 * counters are then just brought in line with the log (after a sync merge).
 */
async function commitOps(build: (log: QazaOpLog) => QazaOpDraft[]): Promise<{
  counters: CounterMap;
  before: Record<string, QazaCounterState>;
  after: Record<string, QazaCounterState>;
  /** The operations `build` asked for that were added (one already in the log is not). */
  added: QazaOp[];
}> {
  return withKeyLock(DB_KEYS.qazaOps, async () => {
    const local = await readOpsLocal();
    // Strict: a log storage failed to return must not be rewritten as empty.
    const read = toQazaOpLog(await readJSONStrict<unknown>(DB_KEYS.qazaOps, null));
    const scrubbed = await scrubDatedFastingOps(read, local.deviceId);
    let log = scrubbed;
    const adopted = await adoptExternalChanges(log, local);
    let added: QazaOp[] = [];
    const append = (drafts: QazaOpDraft[]) => {
      added = [];
      if (drafts.length === 0) return;
      const at = nextQazaOpTime(log, Date.now());
      const stamp = Date.parse(at).toString(36);
      const known = new Set(log.ops.map((op) => op.id));
      const ops: QazaOp[] = [];
      drafts.forEach((draft, index) => {
        const op: QazaOp = {
          ...draft,
          id: draft.id ?? `${local.deviceId}-${stamp}-${index}`,
          at: draft.at ?? at,
          deviceId: local.deviceId,
        };
        if (!known.has(op.id)) ops.push(op);
      });
      added = ops;
      log = { ...log, ops: [...log.ops, ...ops] };
    };
    append(adopted);
    const before = deriveQazaCounters(log);
    const stored = log;
    append(build(log));
    log = foldQazaOps(log, Date.now());
    if (log !== stored || adopted.length > 0 || scrubbed !== read) {
      await writeJSON(DB_KEYS.qazaOps, log);
    }
    const counters = await materialize(log, local);
    return { counters, before, after: deriveQazaCounters(log), added };
  });
}

const DEFAULT_ROZA: QazaRozaCounter = { remaining: 0, completed: 0 };

async function readRoza(): Promise<QazaRozaCounter> {
  return readJSON<QazaRozaCounter>(DB_KEYS.qazaRoza, DEFAULT_ROZA);
}

const completedOf = (states: Record<string, QazaCounterState>, key: string): number =>
  states[key]?.completed ?? 0;

export const QazaRepository = {
  async getCounters(): Promise<QazaCounter[]> {
    const map = await readCounters();
    return QAZA_PRAYERS.map((prayerId) => map[prayerId]);
  },

  async getCounter(prayerId: QazaPrayer): Promise<QazaCounter> {
    return (await readCounters())[prayerId];
  },

  /**
   * Brings the stored counters in line with the op log. Called after cloud
   * sync merged another device's operations into it.
   */
  async syncCountersFromLog(): Promise<void> {
    await commitOps(() => []);
  },

  /** A manual set: replaces the counter as of now; later operations apply on top. */
  async setCounter(
    prayerId: QazaPrayer,
    remaining: number,
    completed: number,
  ): Promise<QazaCounter> {
    const { counters } = await commitOps(() => [
      {
        key: prayerId,
        kind: "set",
        remaining: normalizeCount(remaining),
        completed: normalizeCount(completed),
      },
    ]);
    return counters[prayerId];
  },

  /**
   * Atomically apply remaining/completed for multiple prayers in one write.
   * Used by the lifetime calculator so the qaza screen updates in a single refresh.
   */
  async setCounters(
    updates: Partial<Record<QazaPrayer, { remaining: number; completed: number }>>,
  ): Promise<QazaCounter[]> {
    const { counters } = await commitOps(() =>
      QAZA_PRAYERS.flatMap((prayerId): QazaOpDraft[] => {
        const update = updates[prayerId];
        if (!update) return [];
        return [
          {
            key: prayerId,
            kind: "set",
            remaining: normalizeCount(update.remaining),
            completed: normalizeCount(update.completed),
          },
        ];
      }),
    );
    return QAZA_PRAYERS.map((prayerId) => counters[prayerId]);
  },

  /**
   * Applies a pulled counter that carries absolute numbers only: one written by
   * a build from before the op log. It counts as a set at its `updatedAt`, with
   * an id every device derives the same way, so it enters the log once.
   */
  async applyRemoteCounter(prayerId: QazaPrayer, counter: QazaCounter): Promise<void> {
    await commitOps(() => [
      {
        key: prayerId,
        kind: "set",
        remaining: normalizeCount(counter.remaining),
        completed: normalizeCount(counter.completed),
        ...(counter.updatedAt
          ? { id: legacySetOpId(prayerId, counter.updatedAt), at: counter.updatedAt }
          : {}),
      },
    ]);
  },

  async resetCounter(prayerId: QazaPrayer): Promise<QazaCounter> {
    return this.setCounter(prayerId, 0, 0);
  },

  async resetAllCounters(): Promise<QazaCounter[]> {
    const { counters } = await commitOps(() =>
      QAZA_PRAYERS.map(
        (prayerId): QazaOpDraft => ({ key: prayerId, kind: "set", remaining: 0, completed: 0 }),
      ),
    );
    return QAZA_PRAYERS.map((prayerId) => counters[prayerId]);
  },

  /**
   * One more (or, negative, one fewer) qaza owed. With `date` it is the debt of
   * that day's Salah: two devices recording the same change of the same day
   * produce the same operation, so it is counted once.
   */
  async incrementRemaining(
    prayerId: QazaPrayer,
    by = 1,
    link?: { date?: string },
  ): Promise<QazaCounter> {
    const amount = Math.round(by);
    const { counters } = await commitOps((log) => [
      {
        key: prayerId,
        kind: "add",
        amount,
        ...(link?.date
          ? { id: dayDebtOpId(log, prayerId, link.date, amount), date: link.date }
          : {}),
      },
    ]);
    return counters[prayerId];
  },

  /** Performs qaza: remaining decreases, completed increases. */
  async performQaza(prayerId: QazaPrayer, by = 1): Promise<QazaCounter> {
    const date = getLocalDateString();
    const { counters, before, after } = await commitOps(() => [
      { key: prayerId, kind: "done", amount: Math.max(0, Math.round(by)) },
    ]);
    const step = completedOf(after, prayerId) - completedOf(before, prayerId);
    if (step > 0) {
      try {
        await this.incrementDailyProgress(prayerId, date, step);
      } catch (error) {
        // Compensate so lifetime counters and daily progress stay aligned.
        await commitOps(() => [{ key: prayerId, kind: "done", amount: -step }]);
        throw error;
      }
    }
    return counters[prayerId];
  },

  /**
   * Takes back up to `by` completed qaza (completed → owed) without touching
   * the daily progress. Returns how many were taken back.
   */
  async revertCompleted(prayerId: QazaPrayer, by = 1): Promise<number> {
    const { before, after } = await commitOps(() => [
      { key: prayerId, kind: "done", amount: -Math.max(0, Math.round(by)) },
    ]);
    return completedOf(before, prayerId) - completedOf(after, prayerId);
  },

  async getRoza(): Promise<QazaRozaCounter> {
    return readRoza();
  },

  /** A manual set of the fasting-debt counter (also carries the estimate of fasts missed). */
  async setRoza(next: QazaRozaCounter): Promise<QazaRozaCounter> {
    await commitOps(() => [
      {
        key: ROZA_KEY,
        kind: "set",
        remaining: normalizeCount(next.remaining),
        completed: normalizeCount(next.completed),
        ...(next.estimatedMissed != null
          ? { estimatedMissed: normalizeCount(next.estimatedMissed) }
          : {}),
      },
    ]);
    return readRoza();
  },

  /**
   * More (or, negative, fewer) fasts owed, as an operation: it adds to whatever
   * the counter is, on every device, instead of replacing it (D78).
   *
   * With `dates` it is the debt of those days, one operation each. Which days
   * they are is private (the list includes excused days), so the operations in
   * the synced log carry no day: the day → operation link is a claim in a local
   * store that syncs only through the encrypted vault. A day that already has a
   * claim here is skipped (and one without is not removed), so accepting the
   * same offer twice counts each day once; `by` then only gives the direction.
   * Days another device counted too are reconciled by
   * {@link dedupeFastingDayClaims} once the claims meet through the vault.
   */
  async addRoza(by: number, link?: { dates?: readonly string[] }): Promise<QazaRozaCounter> {
    const amount = Math.round(by);
    if (!link?.dates) {
      if (amount !== 0) await commitOps(() => [{ key: ROZA_KEY, kind: "add", amount }]);
      return readRoza();
    }
    const claims = Object.values(await readJSON<ClaimMap>(DB_KEYS.fastingDayClaims, {}));
    const wanted = new Set(link.dates);
    if (amount >= 0) {
      const claimed = new Set(claims.map((claim) => claim.date));
      const fresh = [...wanted].filter((date) => !claimed.has(date));
      if (fresh.length === 0) return readRoza();
      // The count first: if the claim write below is lost, nothing owed is lost.
      const { added } = await commitOps(() =>
        fresh.map((): QazaOpDraft => ({ key: ROZA_KEY, kind: "add", amount: 1 })),
      );
      await updateFastingDayClaims(
        added.flatMap((op, index): FastingDayClaim[] => {
          const date = fresh[index];
          return date ? [{ date, op: op.id, at: op.at }] : [];
        }),
      );
    } else {
      const dropped = claims.filter((claim) => wanted.has(claim.date));
      if (dropped.length === 0) return readRoza();
      // Each of those days stops counting: its operation is voided (by id).
      await commitOps((log) => {
        const voided = new Set(log.ops.map((op) => op.voids));
        return dropped
          .filter((claim) => !voided.has(claim.op))
          .map(
            (claim): QazaOpDraft => ({
              id: voidOpId(claim.op),
              key: ROZA_KEY,
              kind: "add",
              amount: 0,
              voids: claim.op,
            }),
          );
      });
      await updateFastingDayClaims(dropped, true);
    }
    return readRoza();
  },

  /**
   * Makes every claimed fasting day count once. Two devices can add the same
   * day while apart (each with its own operation); once both claims are known
   * here (they arrive through the vault), all but the latest operation of that
   * day are voided. Safe to call any time; a no-op when nothing is duplicated.
   */
  async dedupeFastingDayClaims(): Promise<void> {
    const claims = Object.values(await readJSON<ClaimMap>(DB_KEYS.fastingDayClaims, {}));
    if (claims.length === 0) return;
    await commitOps((log) =>
      planFastingClaimVoids(claims, log).map(
        (op): QazaOpDraft => ({
          id: voidOpId(op),
          key: ROZA_KEY,
          kind: "add",
          amount: 0,
          voids: op,
        }),
      ),
    );
  },

  async performRoza(by = 1): Promise<QazaRozaCounter> {
    await commitOps(() => [{ key: ROZA_KEY, kind: "done", amount: Math.max(0, Math.round(by)) }]);
    return readRoza();
  },

  /**
   * Un-counts a made-up fast: one more owed, one fewer completed. The debt
   * comes back even when the completed count is already zero.
   */
  async restoreRoza(by = 1): Promise<QazaRozaCounter> {
    await commitOps(() => [
      { key: ROZA_KEY, kind: "done", amount: -Math.max(0, Math.round(by)), force: true },
    ]);
    return readRoza();
  },

  async resetRoza(): Promise<QazaRozaCounter> {
    return this.setRoza({ remaining: 0, completed: 0 });
  },

  /** Applies a pulled fasting-debt counter from a build without the op log (see {@link applyRemoteCounter}). */
  async applyRemoteRoza(roza: QazaRozaCounter): Promise<void> {
    await commitOps(() => [
      {
        key: ROZA_KEY,
        kind: "set",
        remaining: normalizeCount(roza.remaining),
        completed: normalizeCount(roza.completed),
        ...(roza.estimatedMissed != null
          ? { estimatedMissed: normalizeCount(roza.estimatedMissed) }
          : {}),
        ...(roza.updatedAt
          ? { id: legacySetOpId(ROZA_KEY, roza.updatedAt), at: roza.updatedAt }
          : {}),
      },
    ]);
  },

  async getPlan(date: string): Promise<QazaDailyPlan | undefined> {
    const plans = await readJSON<Record<string, QazaDailyPlan>>(DB_KEYS.qazaDailyPlans, {});
    return plans[date];
  },

  async setPlan(plan: QazaDailyPlan): Promise<QazaDailyPlan> {
    await updateJSON<Record<string, QazaDailyPlan>>(DB_KEYS.qazaDailyPlans, {}, (plans) => {
      plans[plan.date] = plan;
      return plans;
    });
    return plan;
  },

  async getSchedule(): Promise<QazaSchedule> {
    const stored = await readJSON<QazaSchedule | null>(DB_KEYS.qazaSchedule, null);
    if (stored) {
      return { targets: normalizeScheduleTargets(stored.targets) };
    }

    // Fall back to the most recent legacy per-date plan, if any.
    const plans = await readJSON<Record<string, QazaDailyPlan>>(DB_KEYS.qazaDailyPlans, {});
    const latestDate = Object.keys(plans).sort().at(-1);
    if (!latestDate) return EMPTY_SCHEDULE;
    return { targets: normalizeScheduleTargets(plans[latestDate]?.targets ?? {}) };
  },

  async setSchedule(schedule: QazaSchedule): Promise<QazaSchedule> {
    const value: QazaSchedule = { targets: normalizeScheduleTargets(schedule.targets) };
    await writeJSON(DB_KEYS.qazaSchedule, value);
    return value;
  },

  async getDailyProgress(date: string): Promise<QazaDailyProgress> {
    const map = await this.getAllDailyProgress();
    const progress = map[date];
    if (!progress) return emptyProgress(date);
    return progress;
  },

  async getAllDailyProgress(): Promise<Record<string, QazaDailyProgress>> {
    const map = await readJSON<Record<string, QazaDailyProgress>>(DB_KEYS.qazaDailyProgress, {});
    const normalized: Record<string, QazaDailyProgress> = {};
    for (const [date, progress] of Object.entries(map)) {
      normalized[date] = {
        date,
        completed: normalizeScheduleTargets(progress.completed),
      };
    }
    return normalized;
  },

  async incrementDailyProgress(
    prayerId: QazaPrayer,
    date: string,
    by = 1,
  ): Promise<QazaDailyProgress> {
    const step = Math.max(0, Math.round(by));
    const map = await updateJSON<Record<string, QazaDailyProgress>>(
      DB_KEYS.qazaDailyProgress,
      {},
      (current) => {
        const day = current[date] ?? emptyProgress(date);
        current[date] = {
          date,
          completed: {
            ...day.completed,
            [prayerId]: Math.max(0, (day.completed[prayerId] ?? 0) + step),
          },
        };
        return current;
      },
    );
    return writtenProgress(map, date);
  },

  async decrementDailyProgress(
    prayerId: QazaPrayer,
    date: string,
    by = 1,
  ): Promise<QazaDailyProgress> {
    const step = Math.max(0, Math.round(by));
    const map = await updateJSON<Record<string, QazaDailyProgress>>(
      DB_KEYS.qazaDailyProgress,
      {},
      (current) => {
        const day = current[date] ?? emptyProgress(date);
        current[date] = {
          date,
          completed: {
            ...day.completed,
            [prayerId]: Math.max(0, (day.completed[prayerId] ?? 0) - step),
          },
        };
        return current;
      },
    );
    return writtenProgress(map, date);
  },

  /** Reverses a performed qaza: remaining increases, completed decreases. */
  async undoQaza(prayerId: QazaPrayer, by = 1): Promise<QazaCounter> {
    const step = await this.revertCompleted(prayerId, by);
    if (step > 0) {
      // Prefer the most recent day that still has progress for this prayer so
      // undoing after midnight does not debit today's empty bucket.
      const allProgress = await this.getAllDailyProgress();
      let remaining = step;
      const dates = Object.keys(allProgress).sort().reverse();
      for (const date of dates) {
        if (remaining <= 0) break;
        const have = allProgress[date]?.completed[prayerId] ?? 0;
        if (have <= 0) continue;
        const take = Math.min(remaining, have);
        await this.decrementDailyProgress(prayerId, date, take);
        remaining -= take;
      }
      if (remaining > 0) {
        await this.decrementDailyProgress(prayerId, getLocalDateString(), remaining);
      }
    }
    return this.getCounter(prayerId);
  },
};

export type QazaRepositoryType = typeof QazaRepository;
