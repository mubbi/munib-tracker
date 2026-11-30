import {
  dayDebtOpId,
  deriveQazaCounter,
  type FastingDayClaim,
  foldQazaOps,
  isEmptyQazaOpLog,
  legacySetOpId,
  mergeQazaOpLogs,
  nextQazaOpTime,
  planFastingClaimVoids,
  QAZA_OPS_FOLD_AFTER_MS,
  QAZA_OPS_MAX,
  type QazaOp,
  type QazaOpLog,
  toQazaOpLog,
  voidOpId,
} from "./qaza-ops";

const DAY = 24 * 60 * 60 * 1000;
const T = Date.parse("2026-07-01T00:00:00.000Z");
const at = (minutes: number) => new Date(T + minutes * 60_000).toISOString();

/**
 * One device: its log and a clock. `sync` is a merge with what another device
 * holds, as the blob merge does on a pull.
 */
function device(deviceId: string) {
  let log: QazaOpLog = { v: 1, ops: [] };
  let seq = 0;
  const push = (op: Omit<QazaOp, "id" | "deviceId"> & { id?: string }) => {
    seq += 1;
    log = { ...log, ops: [...log.ops, { id: `${deviceId}-${seq}`, deviceId, ...op }] };
  };
  return {
    get log() {
      return log;
    },
    add: (minutes: number, amount = 1, key = "fajr") =>
      push({ key, kind: "add", amount, at: at(minutes) }),
    done: (minutes: number, amount = 1, key = "fajr") =>
      push({ key, kind: "done", amount, at: at(minutes) }),
    set: (minutes: number, remaining: number, completed = 0, key = "fajr") =>
      push({ key, kind: "set", remaining, completed, at: at(minutes) }),
    /** Day-linked debt, as marking a Salah missed (or clearing it) records it. */
    dayDebt(minutes: number, date: string, amount = 1, key = "fajr") {
      push({
        id: dayDebtOpId(log, key, date, amount),
        key,
        kind: "add",
        amount,
        date,
        at: at(minutes),
      });
    },
    sync(other: { log: QazaOpLog }) {
      log = mergeQazaOpLogs(log, other.log);
    },
    fold(nowMs: number) {
      log = foldQazaOps(log, nowMs);
    },
    value: (key = "fajr") => {
      const { remaining, completed } = deriveQazaCounter(log, key);
      return { remaining, completed };
    },
  };
}

function syncBoth(a: ReturnType<typeof device>, b: ReturnType<typeof device>) {
  a.sync(b);
  b.sync(a);
}

describe("Qaza counters as an operation log (D78)", () => {
  it("concurrent adds on two devices both count", () => {
    const phone = device("phone");
    const tablet = device("tablet");
    phone.set(0, 100);
    syncBoth(phone, tablet);

    phone.add(10); // missed, offline
    tablet.add(11, 2);
    syncBoth(phone, tablet);

    expect(phone.value()).toEqual({ remaining: 103, completed: 0 });
    expect(tablet.value()).toEqual(phone.value());
  });

  it("an add on one device and a made-up Salah on the other net out (the audit's 101 / 99 case)", () => {
    const phone = device("phone");
    const tablet = device("tablet");
    phone.set(0, 100);
    syncBoth(phone, tablet);

    phone.add(10);
    tablet.done(12);
    syncBoth(phone, tablet);

    expect(phone.value()).toEqual({ remaining: 100, completed: 1 });
    expect(tablet.value()).toEqual(phone.value());
  });

  it("a set wins over operations before it; operations after it apply on top", () => {
    const phone = device("phone");
    const tablet = device("tablet");
    phone.set(0, 100);
    syncBoth(phone, tablet);

    tablet.add(10, 5); // before the set: discarded
    phone.set(20, 40); // the manual set
    tablet.add(30); // after the set: applies
    tablet.done(31, 2);
    syncBoth(phone, tablet);

    expect(phone.value()).toEqual({ remaining: 39, completed: 2 });
    expect(tablet.value()).toEqual(phone.value());
  });

  it("the later of two sets wins, whichever device syncs first", () => {
    const phone = device("phone");
    const tablet = device("tablet");
    phone.set(10, 30);
    tablet.set(20, 70);
    tablet.sync(phone);
    phone.sync(tablet);
    expect(phone.value().remaining).toBe(70);
    expect(tablet.value().remaining).toBe(70);

    // Two sets in the same instant: both devices still pick the same one.
    const a = device("a");
    const b = device("b");
    a.set(5, 1);
    b.set(5, 2);
    syncBoth(a, b);
    expect(a.value()).toEqual(b.value());
  });

  it("a reset clears the counter; what is added afterwards on another device still counts", () => {
    const phone = device("phone");
    const tablet = device("tablet");
    phone.set(0, 12, 3);
    syncBoth(phone, tablet);

    tablet.done(5, 2); // before the reset
    phone.set(10, 0, 0); // reset
    tablet.add(15); // missed after the reset
    syncBoth(phone, tablet);

    expect(phone.value()).toEqual({ remaining: 1, completed: 0 });
    expect(tablet.value()).toEqual(phone.value());
  });

  it("the same missed Salah recorded on two devices is counted once", () => {
    const phone = device("phone");
    const tablet = device("tablet");
    phone.dayDebt(10, "2026-07-01");
    tablet.dayDebt(12, "2026-07-01");
    phone.dayDebt(13, "2026-07-01", 1, "asr"); // another Salah of that day
    syncBoth(phone, tablet);

    expect(phone.value()).toEqual({ remaining: 1, completed: 0 });
    expect(tablet.value()).toEqual(phone.value());
    expect(phone.value("asr").remaining).toBe(1);
    expect(phone.log.ops.filter((op) => op.key === "fajr")).toHaveLength(1);
  });

  it("clearing and re-marking the same day keeps its own operations", () => {
    const phone = device("phone");
    const tablet = device("tablet");
    phone.dayDebt(10, "2026-07-01"); // missed
    syncBoth(phone, tablet);
    tablet.dayDebt(20, "2026-07-01", -1); // marked completed after all
    phone.dayDebt(21, "2026-07-01", -1); // the same correction on the phone
    syncBoth(phone, tablet);
    expect(phone.value().remaining).toBe(0);

    tablet.dayDebt(30, "2026-07-01"); // missed again
    syncBoth(phone, tablet);
    expect(phone.value().remaining).toBe(1);
    expect(tablet.value()).toEqual(phone.value());
  });

  it("never goes below zero, and a completion only counts what was owed", () => {
    const phone = device("phone");
    phone.set(0, 1);
    phone.add(1, -5);
    expect(phone.value()).toEqual({ remaining: 0, completed: 0 });
    phone.add(2, 2);
    phone.done(3, 5);
    expect(phone.value()).toEqual({ remaining: 0, completed: 2 });
    phone.done(4, -5); // taken back: only what was completed
    expect(phone.value()).toEqual({ remaining: 2, completed: 0 });
  });

  it("a forced take-back restores the debt even with nothing completed (un-counting a fast)", () => {
    const log: QazaOpLog = {
      v: 1,
      ops: [
        { id: "1", key: "roza", kind: "set", remaining: 3, completed: 0, at: at(0), deviceId: "d" },
        { id: "2", key: "roza", kind: "done", amount: -1, force: true, at: at(1), deviceId: "d" },
      ],
    };
    expect(deriveQazaCounter(log, "roza")).toMatchObject({ remaining: 4, completed: 0 });
  });

  it("keeps the fasting counter's estimate from the winning set", () => {
    const log: QazaOpLog = {
      v: 1,
      ops: [
        {
          id: "1",
          key: "roza",
          kind: "set",
          remaining: 30,
          completed: 0,
          estimatedMissed: 30,
          at: at(0),
          deviceId: "d",
        },
        { id: "2", key: "roza", kind: "done", amount: 2, at: at(1), deviceId: "d" },
      ],
    };
    expect(deriveQazaCounter(log, "roza")).toEqual({
      remaining: 28,
      completed: 2,
      estimatedMissed: 30,
      updatedAt: at(1),
    });
  });

  it("an untouched counter has no value and no time", () => {
    expect(deriveQazaCounter({ v: 1, ops: [] }, "fajr")).toEqual({ remaining: 0, completed: 0 });
    expect(isEmptyQazaOpLog(null)).toBe(true);
    expect(isEmptyQazaOpLog({ v: 1, ops: [] })).toBe(true);
  });

  describe("builds without the log (absolute numbers only)", () => {
    const legacy = (
      key: string,
      remaining: number,
      completed: number,
      updatedAt: string,
    ): QazaOp => ({
      id: legacySetOpId(key, updatedAt),
      key,
      kind: "set",
      remaining,
      completed,
      at: updatedAt,
      deviceId: "legacy",
    });

    it("an old build's number is a set at its time: later operations apply, earlier ones do not", () => {
      const phone = device("phone");
      phone.set(0, 100);
      phone.add(5); // before the old build's write
      phone.add(30); // after it

      // The old build wrote 60 at minute 20; every updated device derives the same op for it.
      const tablet = device("tablet");
      const pulled = { log: { v: 1 as const, ops: [legacy("fajr", 60, 4, at(20))] } };
      phone.sync(pulled);
      tablet.sync(pulled);
      syncBoth(phone, tablet);

      expect(phone.value()).toEqual({ remaining: 61, completed: 4 });
      expect(tablet.value()).toEqual(phone.value());
      expect(phone.log.ops.filter((op) => op.id.startsWith("legacy::"))).toHaveLength(1);
    });

    it("mixed fleet: an old build overwriting later still converges on the updated devices", () => {
      const phone = device("phone");
      const tablet = device("tablet");
      phone.set(0, 10);
      syncBoth(phone, tablet);
      tablet.done(10, 3);
      // The old build (which only ever saw 10) made up one and wrote 9 at minute 15.
      const fromOldBuild = { log: { v: 1 as const, ops: [legacy("fajr", 9, 1, at(15))] } };
      phone.sync(fromOldBuild);
      phone.add(20);
      syncBoth(phone, tablet);

      // Set at 15 → 9 / 1, then the add at 20. The tablet's completions before 15 are superseded.
      expect(phone.value()).toEqual({ remaining: 10, completed: 1 });
      expect(tablet.value()).toEqual(phone.value());
    });
  });

  describe("merge", () => {
    it("is idempotent and order-independent", () => {
      const a = device("a");
      const b = device("b");
      const c = device("c");
      a.set(0, 50);
      a.add(3);
      b.done(4, 2);
      b.dayDebt(5, "2026-07-01");
      c.dayDebt(6, "2026-07-01");
      c.set(7, 20, 1, "asr");

      const abc = mergeQazaOpLogs(mergeQazaOpLogs(a.log, b.log), c.log);
      const cba = mergeQazaOpLogs(c.log, mergeQazaOpLogs(b.log, a.log));
      expect(abc).toEqual(cba);
      expect(mergeQazaOpLogs(abc, abc)).toEqual(abc);
      expect(mergeQazaOpLogs(abc, null)).toEqual(abc);
    });

    it("drops malformed input instead of throwing", () => {
      expect(toQazaOpLog("nope")).toEqual({ v: 1, ops: [] });
      expect(
        toQazaOpLog({ ops: [{ id: 1 }, { id: "x", key: "fajr", kind: "weird", at: at(0) }, null] }),
      ).toEqual({ v: 1, ops: [] });
      expect(mergeQazaOpLogs({ ops: "x" }, undefined)).toEqual({ v: 1, ops: [] });
    });
  });

  describe("fold", () => {
    const later = T + QAZA_OPS_FOLD_AFTER_MS + 10 * DAY;

    it("replaces old operations with one baseline per counter and keeps the value", () => {
      const phone = device("phone");
      phone.set(0, 100);
      phone.add(1, 3);
      phone.done(2, 5);
      phone.set(3, 7, 0, "asr");
      const before = { fajr: phone.value(), asr: phone.value("asr") };

      phone.fold(later);

      // Fajr's three operations become one baseline; Asr's lone set already is one.
      expect(phone.log.ops.map((op) => [op.key, op.kind, op.fold === true])).toEqual([
        ["fajr", "set", true],
        ["asr", "set", false],
      ]);
      // The baseline keeps the time of the last operation it sums up.
      expect(phone.log.ops[0]?.at).toBe(at(2));
      expect({ fajr: phone.value(), asr: phone.value("asr") }).toEqual(before);
      // Folding again changes nothing.
      const once = phone.log;
      phone.fold(later + DAY);
      expect(phone.log).toBe(once);
    });

    it("leaves recent operations alone", () => {
      const phone = device("phone");
      phone.set(0, 100);
      const log = phone.log;
      phone.fold(T + 30 * DAY);
      expect(phone.log).toBe(log);
    });

    it("two devices folding independently converge", () => {
      const phone = device("phone");
      const tablet = device("tablet");
      phone.set(0, 100);
      phone.add(1);
      syncBoth(phone, tablet);
      tablet.done(2, 4);
      syncBoth(phone, tablet);

      // Both fold on their own, on different days, then keep working.
      phone.fold(later);
      tablet.fold(later + 3 * DAY);
      const recent = (later - T) / 60_000;
      phone.add(recent + 10);
      tablet.done(recent + 20);
      syncBoth(phone, tablet);

      expect(phone.value()).toEqual({ remaining: 97, completed: 5 });
      expect(tablet.value()).toEqual(phone.value());
      // One baseline survives, and the two logs are the same.
      expect(phone.log.ops.filter((op) => op.fold)).toHaveLength(1);
      expect(mergeQazaOpLogs(tablet.log, phone.log)).toEqual(phone.log);
    });

    it("a device that has not folded yet converges with one that has", () => {
      const phone = device("phone");
      const tablet = device("tablet");
      phone.set(0, 100);
      phone.add(1, 2);
      syncBoth(phone, tablet);

      phone.fold(later);
      syncBoth(phone, tablet);

      expect(tablet.value()).toEqual({ remaining: 102, completed: 0 });
      expect(tablet.log).toEqual(phone.log);
    });

    it("keeps the log bounded when there are too many recent operations", () => {
      const ops: QazaOp[] = Array.from({ length: QAZA_OPS_MAX + 500 }, (_, index) => ({
        id: `op-${index}`,
        key: "fajr",
        kind: "add",
        amount: 1,
        // Spread over 50 days: all younger than the 90-day horizon.
        at: new Date(T + index * 28 * 60_000).toISOString(),
        deviceId: "d",
      }));
      const log = foldQazaOps({ v: 1, ops }, T + 50 * DAY);

      expect(log.ops.length).toBeLessThanOrEqual(QAZA_OPS_MAX);
      expect(deriveQazaCounter(log, "fajr").remaining).toBe(QAZA_OPS_MAX + 500);
    });

    it("drops an operation that arrives after a fold has passed its time (documented limit)", () => {
      const phone = device("phone");
      const stale = device("stale");
      phone.set(0, 100);
      phone.add(1);
      stale.add(5, 9); // never synced before the fold
      phone.fold(later);
      phone.sync(stale);
      expect(phone.value().remaining).toBe(101);
    });
  });

  it("stamps a new local operation after everything already in the log", () => {
    const log: QazaOpLog = {
      v: 1,
      ops: [
        // From a device whose clock runs ten minutes ahead.
        { id: "x", key: "fajr", kind: "add", amount: 1, at: at(10), deviceId: "fast" },
      ],
    };
    expect(nextQazaOpTime(log, T)).toBe(new Date(T + 10 * 60_000 + 1).toISOString());
    expect(nextQazaOpTime(log, T + 60 * 60_000)).toBe(at(60));
  });
});

describe("fasting days two devices both added (D78, amended: the days are private)", () => {
  const DAYS = ["2026-02-18", "2026-02-19", "2026-02-20"];

  /**
   * A device with the plaintext log (synced to the server) and its private
   * claims (day → operation), which only travel through the vault.
   */
  function fastingDevice(deviceId: string) {
    let log: QazaOpLog = { v: 1, ops: [] };
    let claims: FastingDayClaim[] = [];
    let seq = 0;
    const append = (op: Omit<QazaOp, "id" | "deviceId" | "key"> & { id?: string }) => {
      seq += 1;
      const full: QazaOp = { id: `${deviceId}-${seq}`, deviceId, key: "roza", ...op };
      log = { ...log, ops: [...log.ops, full] };
      return full;
    };
    const self = {
      get log() {
        return log;
      },
      get claims() {
        return claims;
      },
      set: (minutes: number, remaining: number) =>
        append({ kind: "set", remaining, completed: 0, at: at(minutes) }),
      /** Accepts the make-up offer for `dates` (skipping days it already claims). */
      accept(minutes: number, dates: string[]) {
        for (const date of dates) {
          if (claims.some((claim) => claim.date === date)) continue;
          const op = append({ kind: "add", amount: 1, at: at(minutes) });
          claims = [...claims, { date, op: op.id, at: op.at }];
        }
      },
      /** Plaintext sync: the logs merge. The server only ever sees this. */
      syncLog(other: { log: QazaOpLog }) {
        log = mergeQazaOpLogs(log, other.log);
      },
      /** Vault sync: the claims merge (one item per claim), then duplicates are voided. */
      syncVault(other: { claims: FastingDayClaim[] }) {
        const known = new Set(claims.map((claim) => `${claim.date}|${claim.op}`));
        claims = [
          ...claims,
          ...other.claims.filter((claim) => !known.has(`${claim.date}|${claim.op}`)),
        ];
        self.dedupe();
      },
      dedupe() {
        for (const op of planFastingClaimVoids(claims, log)) {
          append({ id: voidOpId(op), kind: "add", amount: 0, voids: op, at: at(100_000 + seq) });
        }
      },
      remaining: () => deriveQazaCounter(log, "roza").remaining,
    };
    return self;
  }

  it("with the vault on both devices each day counts once, and the logs agree", () => {
    const phone = fastingDevice("phone");
    const tablet = fastingDevice("tablet");
    phone.set(0, 2);
    tablet.syncLog(phone);

    // Both accept the same offer while apart.
    phone.accept(10, DAYS);
    tablet.accept(12, DAYS);
    phone.syncLog(tablet);
    tablet.syncLog(phone);
    expect(phone.remaining()).toBe(8); // not yet reconciled

    phone.syncVault(tablet);
    tablet.syncVault(phone);
    phone.syncLog(tablet);
    tablet.syncLog(phone);

    expect(phone.remaining()).toBe(5);
    expect(tablet.remaining()).toBe(5);
    expect(tablet.log).toEqual(phone.log);
    // Both devices voided the same three operations with the same ids: no double void.
    expect(phone.log.ops.filter((op) => op.voids)).toHaveLength(3);
  });

  it("with the vault on one device only the total stays as added, then reconciles once the other unlocks", () => {
    const phone = fastingDevice("phone"); // vault set up
    const tablet = fastingDevice("tablet"); // no vault yet
    phone.accept(10, DAYS);
    tablet.accept(12, DAYS);
    phone.syncLog(tablet);
    tablet.syncLog(phone);

    // The tablet's claims never left it, so nothing can tell the days are the same.
    phone.dedupe();
    expect(phone.remaining()).toBe(6);
    expect(tablet.remaining()).toBe(6);

    // The tablet sets up / unlocks its vault: the claims meet.
    tablet.syncVault(phone);
    phone.syncVault(tablet);
    phone.syncLog(tablet);
    tablet.syncLog(phone);

    expect(phone.remaining()).toBe(3);
    expect(tablet.remaining()).toBe(3);
    expect(tablet.log).toEqual(phone.log);
  });

  it("three devices that learn of each other's claims in different orders converge", () => {
    const a = fastingDevice("a");
    const b = fastingDevice("b");
    const c = fastingDevice("c");
    a.accept(10, DAYS);
    b.accept(11, DAYS.slice(0, 2));
    c.accept(12, DAYS.slice(1));

    a.syncVault(b); // a knows a+b
    c.syncVault(b); // c knows b+c
    b.syncVault(c); // b knows b+c
    for (const x of [a, b, c]) for (const y of [a, b, c]) x.syncVault(y);
    for (const x of [a, b, c]) for (const y of [a, b, c]) x.syncLog(y);
    for (const x of [a, b, c]) for (const y of [a, b, c]) x.syncLog(y);

    expect(a.remaining()).toBe(3);
    expect(b.remaining()).toBe(3);
    expect(c.remaining()).toBe(3);
    expect(b.log).toEqual(a.log);
    expect(c.log).toEqual(a.log);
  });

  it("a manual set between the two adds still wins over the earlier one; the later add applies", () => {
    const phone = fastingDevice("phone");
    const tablet = fastingDevice("tablet");
    phone.accept(10, ["2026-02-18"]);
    tablet.syncLog(phone);
    tablet.set(20, 7); // manual set after the phone's add
    tablet.accept(30, ["2026-02-18"]); // the same day, added again after the set

    phone.syncLog(tablet);
    tablet.syncLog(phone);
    phone.syncVault(tablet);
    tablet.syncVault(phone);
    phone.syncLog(tablet);
    tablet.syncLog(phone);

    // Set 7, plus the add made after it. The add from before the set is the one voided.
    expect(phone.remaining()).toBe(8);
    expect(tablet.remaining()).toBe(8);
    expect(phone.log.ops.find((op) => op.voids)?.voids).toBe("phone-1");
  });

  it("a void cancels its operation whenever either was made, and survives a fold", () => {
    const base: QazaOp[] = [
      { id: "a", key: "roza", kind: "add", amount: 1, at: at(1), deviceId: "x" },
      { id: "b", key: "roza", kind: "add", amount: 1, at: at(2), deviceId: "y" },
    ];
    const voided: QazaOpLog = {
      v: 1,
      ops: [
        ...base,
        {
          id: voidOpId("a"),
          key: "roza",
          kind: "add",
          amount: 0,
          voids: "a",
          at: at(0),
          deviceId: "y",
        },
      ],
    };
    expect(deriveQazaCounter(voided, "roza").remaining).toBe(1);
    const folded = foldQazaOps(voided, T + QAZA_OPS_FOLD_AFTER_MS + 10 * DAY);
    expect(deriveQazaCounter(folded, "roza").remaining).toBe(1);
  });

  it("plans nothing when every day has one claim, or the duplicates are already voided", () => {
    const claims: FastingDayClaim[] = [
      { date: "2026-02-18", op: "a", at: at(1) },
      { date: "2026-02-19", op: "b", at: at(1) },
    ];
    expect(planFastingClaimVoids(claims, { v: 1, ops: [] })).toEqual([]);
    const dup = [...claims, { date: "2026-02-18", op: "c", at: at(5) }];
    expect(planFastingClaimVoids(dup, { v: 1, ops: [] })).toEqual(["a"]);
    const log: QazaOpLog = {
      v: 1,
      ops: [
        {
          id: voidOpId("a"),
          key: "roza",
          kind: "add",
          amount: 0,
          voids: "a",
          at: at(9),
          deviceId: "d",
        },
      ],
    };
    expect(planFastingClaimVoids(dup, log)).toEqual([]);
  });
});
