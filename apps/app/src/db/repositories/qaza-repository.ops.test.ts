import AsyncStorage from "@react-native-async-storage/async-storage";

import { BACKUP_KEYS, DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import {
  __resetBlobRebasesForTests,
  applyRemoteBlob,
  buildBlobRecords,
  reloadBlobStores,
} from "@/sync/blob-sync";
import { deriveQazaCounter, type QazaOp, type QazaOpLog } from "@/sync/qaza-ops";
import { buildSyncRecords } from "@/sync/records";

import { QazaRepository } from "./qaza-repository";

/** D78: the Qaza and fasting-debt counters are derived from an operation log. */

const log = () => readJSON<QazaOpLog>(DB_KEYS.qazaOps, { v: 1, ops: [] });
const ops = async (key = "fajr") => (await log()).ops.filter((op) => op.key === key);
const fajr = async () => {
  const { remaining, completed } = await QazaRepository.getCounter("fajr");
  return { remaining, completed };
};

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetBlobRebasesForTests();
});

describe("writers record operations and the counters follow the log", () => {
  it("set, add, perform, undo and reset each append one operation", async () => {
    await QazaRepository.setCounter("fajr", 10, 0);
    await QazaRepository.incrementRemaining("fajr", 1);
    await QazaRepository.performQaza("fajr", 2);
    await QazaRepository.undoQaza("fajr", 1);
    expect(await fajr()).toEqual({ remaining: 10, completed: 1 });

    const recorded = await ops();
    expect(recorded.map((op) => [op.kind, op.amount ?? [op.remaining, op.completed]])).toEqual([
      ["set", [10, 0]],
      ["add", 1],
      ["done", 2],
      ["done", -1],
    ]);
    // Strictly increasing times and unique ids, all from this install.
    expect(new Set(recorded.map((op) => op.id)).size).toBe(4);
    expect([...recorded].sort((a, b) => (a.at < b.at ? -1 : 1))).toEqual(recorded);
    expect(new Set(recorded.map((op) => op.deviceId)).size).toBe(1);
    // The stored counter is exactly what the log derives.
    expect(await fajr()).toEqual(
      (({ remaining, completed }) => ({ remaining, completed }))(
        deriveQazaCounter(await log(), "fajr"),
      ),
    );

    await QazaRepository.resetAllCounters();
    expect(await fajr()).toEqual({ remaining: 0, completed: 0 });
    expect((await ops()).at(-1)).toMatchObject({ kind: "set", remaining: 0, completed: 0 });
  });

  it("the lifetime calculator's batch is one set per Salah, stamped together", async () => {
    await QazaRepository.setCounters({
      fajr: { remaining: 5, completed: 0 },
      asr: { remaining: 7, completed: 1 },
    });
    const all = (await log()).ops;
    expect(all.map((op) => [op.key, op.kind, op.remaining])).toEqual([
      ["fajr", "set", 5],
      ["asr", "set", 7],
    ]);
    expect(all[0]?.at).toBe(all[1]?.at);
    expect(await QazaRepository.getCounter("asr")).toMatchObject({ remaining: 7, completed: 1 });
  });

  it("performing more than is owed counts only what was owed, in the daily progress too", async () => {
    await QazaRepository.setCounter("fajr", 2, 0);
    await QazaRepository.performQaza("fajr", 5);
    expect(await fajr()).toEqual({ remaining: 0, completed: 2 });
    const progress = await QazaRepository.getAllDailyProgress();
    expect(Object.values(progress)[0]?.completed.fajr).toBe(2);
  });

  it("a failed daily-progress write is compensated with an operation, not a set", async () => {
    await QazaRepository.setCounter("fajr", 4, 1);
    const spy = jest
      .spyOn(QazaRepository, "incrementDailyProgress")
      .mockRejectedValueOnce(new Error("disk full"));

    await expect(QazaRepository.performQaza("fajr", 2)).rejects.toThrow("disk full");
    spy.mockRestore();

    expect(await fajr()).toEqual({ remaining: 4, completed: 1 });
    expect((await ops()).map((op) => [op.kind, op.amount])).toEqual([
      ["set", undefined],
      ["done", 2],
      ["done", -2],
    ]);
  });

  it("day-linked debt gets an id that names the Salah and the day, nothing else", async () => {
    await QazaRepository.incrementRemaining("fajr", 1, { date: "2026-07-01" });
    await QazaRepository.incrementRemaining("fajr", -1, { date: "2026-07-01" });
    await QazaRepository.incrementRemaining("fajr", 1, { date: "2026-07-01" });
    expect((await ops()).map((op) => op.id)).toEqual([
      "day::fajr::2026-07-01::1::add",
      "day::fajr::2026-07-01::2::remove",
      "day::fajr::2026-07-01::3::add",
    ]);
    expect(await fajr()).toEqual({ remaining: 1, completed: 0 });
  });

  it("no operation carries anything but the counter, amounts, time, day and install id (D46)", async () => {
    await QazaRepository.setCounter("fajr", 3, 0);
    await QazaRepository.incrementRemaining("fajr", 1, { date: "2026-07-01" });
    await QazaRepository.performQaza("fajr", 1);
    await QazaRepository.setRoza({ remaining: 4, completed: 0, estimatedMissed: 30 });
    await QazaRepository.restoreRoza(1);
    const allowed = new Set([
      "id",
      "key",
      "kind",
      "amount",
      "remaining",
      "completed",
      "estimatedMissed",
      "force",
      "voids",
      "date",
      "at",
      "deviceId",
    ]);
    // Days added to the fasting debt, then one taken back (a void).
    await QazaRepository.addRoza(2, { dates: ["2026-02-18", "2026-02-19"] });
    await QazaRepository.addRoza(-1, { dates: ["2026-02-18"] });
    for (const op of (await log()).ops) {
      expect(Object.keys(op).filter((field) => !allowed.has(field))).toEqual([]);
      // A day only ever appears on a Salah operation, never on the fasting counter.
      if (op.key === "roza") {
        expect(op.date).toBeUndefined();
        expect(op.id).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      }
    }
  });

  it("the install id is random, stable on the device and kept out of backups", async () => {
    await QazaRepository.setCounter("fajr", 1, 0);
    const local = await readJSON<{ deviceId: string }>(DB_KEYS.qazaOpsLocal, { deviceId: "" });
    expect(local.deviceId).toMatch(/^[0-9a-f]{24}$/);
    await QazaRepository.incrementRemaining("fajr", 1);
    expect((await ops()).map((op) => op.deviceId)).toEqual([local.deviceId, local.deviceId]);
    expect(BACKUP_KEYS).toContain(DB_KEYS.qazaOps);
    expect(BACKUP_KEYS).not.toContain(DB_KEYS.qazaOpsLocal);
  });
});

describe("the fasting-debt counter", () => {
  it("set, make up, un-count and reset are operations too", async () => {
    await QazaRepository.setRoza({ remaining: 10, completed: 0, estimatedMissed: 10 });
    await QazaRepository.performRoza(3);
    expect(await QazaRepository.getRoza()).toMatchObject({
      remaining: 7,
      completed: 3,
      estimatedMissed: 10,
    });
    await QazaRepository.restoreRoza(1);
    expect(await QazaRepository.getRoza()).toMatchObject({ remaining: 8, completed: 2 });

    expect((await ops("roza")).map((op) => op.kind)).toEqual(["set", "done", "done"]);

    await QazaRepository.resetRoza();
    const reset = await QazaRepository.getRoza();
    expect(reset).toMatchObject({ remaining: 0, completed: 0 });
    expect(reset.estimatedMissed).toBeUndefined();
  });

  it("a set ignores a stale updatedAt the caller passes back (undo of an edit)", async () => {
    await QazaRepository.setRoza({ remaining: 10, completed: 0 });
    const before = await QazaRepository.getRoza();
    await QazaRepository.setRoza({ ...before, remaining: 12 });
    await QazaRepository.setRoza(before); // undo, with the old timestamp still on it
    expect((await QazaRepository.getRoza()).remaining).toBe(10);
  });
});

describe("adding fasts owed (the estimate, and the Ramadan make-up offer)", () => {
  const roza = async () => {
    const { remaining, completed } = await QazaRepository.getRoza();
    return { remaining, completed };
  };
  /** Another device's log, merged in as a pull does. */
  async function pull(remote: QazaOp[]) {
    await applyRemoteBlob("qaza_ops", { value: { v: 1, ops: remote } }, "2026-07-02T00:00:00.000Z");
    await reloadBlobStores(["qaza_ops"]);
  }
  const soon = (ms: number) => new Date(Date.now() + ms).toISOString();

  it("an add sums with a concurrent add and a concurrent make-up from another device", async () => {
    await QazaRepository.setRoza({ remaining: 10, completed: 0 });

    // This device adds an estimate of 30; the tablet meanwhile adds 5 and makes one up.
    await QazaRepository.addRoza(30);
    await pull([
      { id: "tablet-1", key: "roza", kind: "add", amount: 5, at: soon(1000), deviceId: "tablet" },
      { id: "tablet-2", key: "roza", kind: "done", amount: 1, at: soon(2000), deviceId: "tablet" },
    ]);

    expect(await roza()).toEqual({ remaining: 44, completed: 1 });
    expect((await ops("roza")).map((op) => op.kind)).toEqual(["set", "add", "add", "done"]);
  });

  it("the undo is the inverse add and leaves the other device's changes in place", async () => {
    await QazaRepository.setRoza({ remaining: 10, completed: 0 });
    await QazaRepository.addRoza(30);
    await pull([
      { id: "tablet-1", key: "roza", kind: "add", amount: 5, at: soon(1000), deviceId: "tablet" },
    ]);

    await QazaRepository.addRoza(-30); // Undo

    // Restoring the old record (10) would have erased the tablet's 5.
    expect(await roza()).toEqual({ remaining: 15, completed: 0 });
    expect((await ops("roza")).at(-1)).toMatchObject({ kind: "add", amount: -30 });
  });

  it("adding nothing records nothing", async () => {
    await QazaRepository.addRoza(0);
    expect(await ops("roza")).toEqual([]);
  });

  describe("days added by the make-up offer (private: D78, amended)", () => {
    const DAYS = ["2026-02-18", "2026-02-19", "2026-02-20"];
    const claims = async () =>
      Object.values(
        await readJSON<Record<string, { date: string; op: string; at: string }>>(
          DB_KEYS.fastingDayClaims,
          {},
        ),
      );

    it("adds one operation per day; the days are kept in the private claims store only", async () => {
      await QazaRepository.setRoza({ remaining: 2, completed: 1 });
      await QazaRepository.addRoza(3, { dates: DAYS });

      expect(await roza()).toEqual({ remaining: 5, completed: 1 });
      const added = (await ops("roza")).slice(1);
      expect(added.map((op) => [op.kind, op.amount])).toEqual([
        ["add", 1],
        ["add", 1],
        ["add", 1],
      ]);
      // Nothing in the synced log says which days.
      const plaintext = JSON.stringify(await log());
      for (const day of DAYS) expect(plaintext).not.toContain(day);
      expect(plaintext).not.toContain("2026-02");
      expect(added.every((op) => op.date === undefined)).toBe(true);
      // The link day → operation is local (and goes to the vault).
      expect((await claims()).map((claim) => [claim.date, claim.op]).sort()).toEqual(
        DAYS.map((date, index) => [date, added[index]?.id]),
      );
    });

    it("a day that already counts is not added twice", async () => {
      await QazaRepository.setRoza({ remaining: 0, completed: 0 });
      await QazaRepository.addRoza(2, { dates: ["2026-02-18", "2026-02-19"] });
      // More days were logged later: the offer now names three, two already counted.
      await QazaRepository.addRoza(3, { dates: ["2026-02-18", "2026-02-19", "2026-02-21"] });
      expect(await roza()).toEqual({ remaining: 3, completed: 0 });
      expect(await claims()).toHaveLength(3);
    });

    it("taking days back voids their operations and they can be added again", async () => {
      await QazaRepository.setRoza({ remaining: 0, completed: 0 });
      await QazaRepository.addRoza(2, { dates: ["2026-02-18", "2026-02-19"] });
      const [first] = (await ops("roza")).slice(1);

      await QazaRepository.addRoza(-1, { dates: ["2026-02-18", "2026-02-25"] });
      expect(await roza()).toEqual({ remaining: 1, completed: 0 });
      // The void names the operation, never the day.
      expect((await ops("roza")).at(-1)).toMatchObject({
        id: `void::${first?.id}`,
        voids: first?.id,
        amount: 0,
      });
      expect((await claims()).map((claim) => claim.date)).toEqual(["2026-02-19"]);

      await QazaRepository.addRoza(1, { dates: ["2026-02-18"] });
      expect(await roza()).toEqual({ remaining: 2, completed: 0 });
      expect(JSON.stringify(await log())).not.toContain("2026-02");
    });

    it("a day counted here and on another device counts once after the claims meet", async () => {
      await QazaRepository.setRoza({ remaining: 2, completed: 0 });
      await QazaRepository.addRoza(3, { dates: DAYS });
      // The tablet accepted the same offer offline: its own three operations...
      const tabletOps = DAYS.map((_, index) => ({
        id: `tablet-${index}`,
        key: "roza",
        kind: "add" as const,
        amount: 1,
        at: soon(1000 + index),
        deviceId: "tablet",
      }));
      await pull(tabletOps);
      // Until the claims meet nothing can tell they are the same days.
      expect(await roza()).toEqual({ remaining: 8, completed: 0 });

      // ...and its claims, which arrive through the vault (see the mirror's tests).
      const mine = await readJSON<Record<string, unknown>>(DB_KEYS.fastingDayClaims, {});
      await writeJSON(DB_KEYS.fastingDayClaims, {
        ...mine,
        ...Object.fromEntries(
          DAYS.map((date, index) => [
            `${date}|tablet-${index}`,
            { date, op: `tablet-${index}`, at: tabletOps[index]?.at },
          ]),
        ),
      });
      await QazaRepository.dedupeFastingDayClaims();

      expect(await roza()).toEqual({ remaining: 5, completed: 0 });
      // The earlier operation of each day is voided; running it again changes nothing.
      const voids = (await ops("roza")).filter((op) => op.voids);
      expect(voids).toHaveLength(3);
      await QazaRepository.dedupeFastingDayClaims();
      expect((await ops("roza")).filter((op) => op.voids)).toHaveLength(3);
      expect(JSON.stringify(await log())).not.toContain("2026-02");
    });

    it("rewrites a dated fasting operation left by an earlier build and moves the day to the claims", async () => {
      await writeJSON(DB_KEYS.qazaOps, {
        v: 1,
        ops: [
          {
            id: "day::roza::2026-02-18::1::add",
            key: "roza",
            kind: "add",
            amount: 1,
            date: "2026-02-18",
            at: new Date(Date.now() - 1000).toISOString(),
            deviceId: "old",
          },
          // A Salah operation keeps its day: the Salah log syncs it anyway.
          {
            id: "day::fajr::2026-02-18::1::add",
            key: "fajr",
            kind: "add",
            amount: 1,
            date: "2026-02-18",
            at: new Date(Date.now() - 900).toISOString(),
            deviceId: "old",
          },
        ],
      });

      await QazaRepository.syncCountersFromLog();

      const [fasting] = await ops("roza");
      expect(fasting?.date).toBeUndefined();
      expect(fasting?.id).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(await roza()).toEqual({ remaining: 1, completed: 0 });
      expect((await claims()).map((claim) => [claim.date, claim.op])).toEqual([
        ["2026-02-18", fasting?.id],
      ]);
      expect((await ops("fajr"))[0]).toMatchObject({
        id: "day::fajr::2026-02-18::1::add",
        date: "2026-02-18",
      });
    });
  });
});

describe("first run after the update (migration)", () => {
  it("turns the stored numbers into a baseline set at their own time", async () => {
    // What a build without the log left behind.
    await writeJSON(DB_KEYS.qazaCounters, {
      fajr: {
        prayerId: "fajr",
        remaining: 40,
        completed: 6,
        updatedAt: "2026-06-01T10:00:00.000Z",
      },
    });
    await writeJSON(DB_KEYS.qazaRoza, {
      remaining: 12,
      completed: 1,
      estimatedMissed: 20,
      updatedAt: "2026-06-02T10:00:00.000Z",
    });

    await QazaRepository.incrementRemaining("fajr", 1);

    expect(await fajr()).toEqual({ remaining: 41, completed: 6 });
    const [baseline] = await ops();
    expect(baseline).toMatchObject({
      id: "legacy::fajr::2026-06-01T10:00:00.000Z",
      kind: "set",
      remaining: 40,
      completed: 6,
      at: "2026-06-01T10:00:00.000Z",
    });
    expect(await QazaRepository.getRoza()).toMatchObject({
      remaining: 12,
      completed: 1,
      estimatedMissed: 20,
    });
    expect((await ops("roza"))[0]).toMatchObject({ id: "legacy::roza::2026-06-02T10:00:00.000Z" });
    // Counters that were never touched get no operation and stay "untouched" for sync.
    expect(await ops("asr")).toEqual([]);
    expect((await QazaRepository.getCounter("asr")).updatedAt).toBeUndefined();
  });

  it("is a no-op for a fresh install", async () => {
    await QazaRepository.syncCountersFromLog();
    expect((await log()).ops).toEqual([]);
    expect(await fajr()).toEqual({ remaining: 0, completed: 0 });
  });

  it("adopts numbers written from outside the log later on (a restored backup) as a set now", async () => {
    await QazaRepository.setCounter("fajr", 10, 0);
    await QazaRepository.incrementRemaining("fajr", 1);

    // A restore replaces the stored counters without going through the repository.
    await writeJSON(DB_KEYS.qazaCounters, {
      fajr: { prayerId: "fajr", remaining: 3, completed: 9, updatedAt: "2020-01-01T00:00:00.000Z" },
    });
    await QazaRepository.performQaza("fajr", 1);

    expect(await fajr()).toEqual({ remaining: 2, completed: 10 });
    const recorded = await ops();
    expect(recorded.at(-2)).toMatchObject({ kind: "set", remaining: 3, completed: 9 });
    // Stamped now, not with the restored record's old time, so it is not discarded.
    expect((recorded.at(-2) as QazaOp).at > (recorded.at(-3) as QazaOp).at).toBe(true);
  });
});

describe("cloud sync", () => {
  const T1 = "2026-07-01T00:00:00.000Z";
  const T2 = "2026-07-02T00:00:00.000Z";
  const remoteOp = (over: Partial<QazaOp>): QazaOp => ({
    id: "tablet-1",
    key: "fajr",
    kind: "add",
    amount: 1,
    at: new Date(Date.now() + 1000).toISOString(),
    deviceId: "tablet",
    ...over,
  });

  it("pushes the log as `qaza_ops` and the derived numbers, marked, for builds without it", async () => {
    await QazaRepository.setCounter("fajr", 5, 0);
    const blob = (await buildBlobRecords(T1)).find((record) => record.entity === "qaza_ops");
    expect((blob?.data as { value: QazaOpLog } | undefined)?.value.ops).toHaveLength(1);

    const typed = buildSyncRecords({
      nowIso: T1,
      prayerLogs: [],
      zikrProgress: [],
      qazaCounters: await QazaRepository.getCounters(),
      roza: await QazaRepository.getRoza(),
      preferences: { favoriteZikrIds: [], favoriteZikrOrder: [] } as never,
      tombstones: [],
      duaFavorites: { order: [] },
      duroodFavorites: { order: [] },
      nameFavorites: { order: [] },
      quranBookmarks: [],
      quranLastRead: null,
      hadithBookmarks: [],
      customTasbeeh: { items: [] },
    });
    const record = typed.find((r) => r.entity === "qaza_entries" && r.id === "fajr");
    // The same fields an older build reads, plus the marker.
    expect(record?.data).toMatchObject({ prayerId: "fajr", remaining: 5, completed: 0, ops: 1 });
    expect(record?.updatedAt).toBe((await ops())[0]?.at);
  });

  it("does not push an empty log from a device that never touched its counters", async () => {
    await QazaRepository.syncCountersFromLog();
    expect((await buildBlobRecords(T1)).some((record) => record.entity === "qaza_ops")).toBe(false);
  });

  it("merges another device's operations and re-derives the counters", async () => {
    await QazaRepository.setCounter("fajr", 100, 0);
    await QazaRepository.incrementRemaining("fajr", 1); // this device, offline
    await buildBlobRecords(T1);

    // The tablet made one up meanwhile; its log has only its own operation.
    const applied = await applyRemoteBlob(
      "qaza_ops",
      { value: { v: 1, ops: [remoteOp({ kind: "done", amount: 1 })] } },
      T2,
    );
    await reloadBlobStores(["qaza_ops"]);

    expect(applied).toBe(true);
    expect(await fajr()).toEqual({ remaining: 100, completed: 1 });
    // The merged log differs from what the server sent, so it goes back up.
    const pushed = (await buildBlobRecords("2026-07-03T00:00:00.000Z")).find(
      (record) => record.entity === "qaza_ops",
    );
    expect(pushed?.updatedAt).toBe("2026-07-03T00:00:00.000Z");
    expect((pushed?.data as { value: QazaOpLog } | undefined)?.value.ops).toHaveLength(3);
  });

  it("a set from another device wins over earlier local operations; later local ones apply", async () => {
    await QazaRepository.setCounter("fajr", 100, 0);
    await QazaRepository.incrementRemaining("fajr", 5);
    const setAt = new Date(Date.now() + 500).toISOString();
    await applyRemoteBlob(
      "qaza_ops",
      { value: { v: 1, ops: [remoteOp({ kind: "set", remaining: 40, completed: 0, at: setAt })] } },
      T2,
    );
    await reloadBlobStores(["qaza_ops"]);
    expect(await fajr()).toEqual({ remaining: 40, completed: 0 });

    await QazaRepository.incrementRemaining("fajr", 1);
    expect(await fajr()).toEqual({ remaining: 41, completed: 0 });
  });

  it("an absolute number from a build without the log becomes one set, however often it arrives", async () => {
    await QazaRepository.setCounter("fajr", 10, 0);
    const later = new Date(Date.now() + 60_000).toISOString();
    const counter = { prayerId: "fajr" as const, remaining: 7, completed: 2, updatedAt: later };

    await QazaRepository.applyRemoteCounter("fajr", counter);
    await QazaRepository.applyRemoteCounter("fajr", counter);

    expect(await fajr()).toEqual({ remaining: 7, completed: 2 });
    expect((await ops()).filter((op) => op.id.startsWith("legacy::"))).toHaveLength(1);
  });

  it("an older absolute number does not replace a newer local set", async () => {
    await QazaRepository.setCounter("fajr", 10, 0);
    await QazaRepository.applyRemoteCounter("fajr", {
      prayerId: "fajr",
      remaining: 99,
      completed: 0,
      updatedAt: "2020-01-01T00:00:00.000Z",
    });
    expect(await fajr()).toEqual({ remaining: 10, completed: 0 });
  });
});
