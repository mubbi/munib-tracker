import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { QazaRepository } from "@/db/repositories/qaza-repository";
import { readJSON, writeJSON } from "@/db/store";
import { DEFAULT_CALCULATION_METHOD, DEFAULT_MADHAB } from "@/lib/prayer-times";
import { trackerStore } from "@/stores/tracker-store";
import { defined } from "@/test-support/assert";

import { heldMerge, readBlobHold, setBlobHold } from "./blob-hold";
import {
  __resetBlobRebasesForTests,
  applyRemoteBlob,
  BLOB_ENTITIES,
  buildBlobRecords,
  keepExactCoordinates,
  reloadBlobStores,
} from "./blob-sync";

const T1 = "2026-07-01T00:00:00.000Z";
const T2 = "2026-07-02T00:00:00.000Z";
const T3 = "2026-07-03T00:00:00.000Z";

type Entity = (typeof BLOB_ENTITIES)[number];
type Records = Awaited<ReturnType<typeof buildBlobRecords>>;

/**
 * Swaps hooks on a registered blob entity (the same object the module looks
 * up), restored after each test. Exercises the generic machinery's optional
 * hooks (gate / stash / pushPaused / releaseHold / merge) deterministically.
 */
const restores: Array<() => void> = [];
function patchEntity(entity: string, patch: Partial<Entity>): Entity {
  const e = defined(
    BLOB_ENTITIES.find((x) => x.entity === entity),
    `blob entity ${entity}`,
  );
  const original = { ...e };
  Object.assign(e, patch);
  restores.push(() => {
    for (const key of Object.keys(patch)) delete (e as unknown as Record<string, unknown>)[key];
    Object.assign(e, original);
  });
  return e;
}

function recordOf(records: Records, entity: string) {
  return records.find((r) => r.entity === entity);
}

const DAY_A = { "2026-07-01": { status: "fasted", updatedAt: T1 } };
const DAY_B = { "2026-07-02": { status: "intended", updatedAt: T2 } };

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetBlobRebasesForTests();
});

afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
  jest.restoreAllMocks();
});

describe("keepExactCoordinates", () => {
  it.each([
    ["a null remote", { latitude: 1, longitude: 2 }, null, null],
    ["a non-object remote", { latitude: 1, longitude: 2 }, "remote", "remote"],
    ["a null local", null, { latitude: 1, longitude: 2 }, { latitude: 1, longitude: 2 }],
    ["a non-object local", 7, { latitude: 1, longitude: 2 }, { latitude: 1, longitude: 2 }],
  ])("returns the remote as-is for %s", (_label, local, remote, expected) => {
    expect(keepExactCoordinates(local, remote)).toEqual(expected);
  });
});

describe("location pristine rule", () => {
  const base = { latitude: 21.4225, longitude: 39.8262, label: "Makkah" };

  it("treats a non-object stored location as pristine (never pushed)", async () => {
    await writeJSON(DB_KEYS.location, "Makkah");
    expect(recordOf(await buildBlobRecords(T1), "location")).toBeUndefined();
  });

  it("treats a location without source / method / madhab as the default seed", async () => {
    await writeJSON(DB_KEYS.location, base);
    expect(recordOf(await buildBlobRecords(T1), "location")).toBeUndefined();
  });

  it("treats explicit default calc settings as pristine", async () => {
    await writeJSON(DB_KEYS.location, {
      ...base,
      source: "default",
      method: DEFAULT_CALCULATION_METHOD,
      madhab: DEFAULT_MADHAB,
    });
    expect(recordOf(await buildBlobRecords(T1), "location")).toBeUndefined();
  });

  it.each([
    ["a non-default source", { source: "gps" }],
    ["a non-default madhab", { madhab: DEFAULT_MADHAB === "hanafi" ? "shafi" : "hanafi" }],
    ["a high-latitude rule", { highLatitudeRule: "seventh_of_the_night" }],
  ])("pushes a location with %s", async (_label, change) => {
    await writeJSON(DB_KEYS.location, { ...base, ...change });
    expect(recordOf(await buildBlobRecords(T1), "location")).toBeDefined();
  });
});

describe("primitive blob values", () => {
  it("a stored primitive is user content, not an empty blob", async () => {
    await writeJSON(DB_KEYS.khatm, 7);
    expect(recordOf(await buildBlobRecords(T1), "khatm")?.data).toEqual({ value: 7 });
  });
});

describe("qaza_ops reload", () => {
  it("re-derives the counters from the op log (tracker not loaded → no refresh)", async () => {
    trackerStore.setState({ isReady: false });
    const sync = jest.spyOn(QazaRepository, "syncCountersFromLog").mockResolvedValue(undefined);
    const refresh = jest.spyOn(trackerStore.getState(), "refresh");
    await reloadBlobStores(["qaza_ops"]);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("gated entities", () => {
  it("a closed gate skips the push", async () => {
    await writeJSON(DB_KEYS.khatm, { ayahsRead: 3 });
    const gate = jest.fn(async () => false);
    patchEntity("khatm", { gate });
    expect(recordOf(await buildBlobRecords(T1), "khatm")).toBeUndefined();
    expect(gate).toHaveBeenCalled();
  });

  it("a closed gate stashes the pulled value without applying it", async () => {
    await writeJSON(DB_KEYS.khatm, { ayahsRead: 3 });
    const stash = jest.fn(async () => undefined);
    patchEntity("khatm", { gate: async () => false, stash });

    await expect(applyRemoteBlob("khatm", { value: { ayahsRead: 9 } }, T1)).resolves.toBe(false);
    expect(stash).toHaveBeenLastCalledWith({ ayahsRead: 9 }, T1);

    await expect(applyRemoteBlob("khatm", {}, T2)).resolves.toBe(false);
    expect(stash).toHaveBeenLastCalledWith(null, T2);
    expect(await readJSON(DB_KEYS.khatm, null)).toEqual({ ayahsRead: 3 });
  });

  it("a closed gate without a stash just drops the pull", async () => {
    patchEntity("khatm", { gate: async () => false });
    await expect(applyRemoteBlob("khatm", { value: { ayahsRead: 9 } }, T1)).resolves.toBe(false);
    expect(await readJSON(DB_KEYS.khatm, null)).toBeNull();
  });

  it("an open gate applies the pull without rebasing later local writes", async () => {
    patchEntity("fasting", { gate: async () => true });
    await writeJSON(DB_KEYS.fasting, { "2026-03-01": "fasted" });
    await applyRemoteBlob("fasting", { value: { "2026-03-02": "fasted" } }, T1);
    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({
      "2026-03-01": "fasted",
      "2026-03-02": "fasted",
    });
    // A gated (ciphertext) value is never rebased: the store's write lands as written.
    await writeJSON(DB_KEYS.fasting, { "2026-03-05": "fasted" });
    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({ "2026-03-05": "fasted" });
  });

  it("without a gate, a stale store write is rebased onto the merged value", async () => {
    await writeJSON(DB_KEYS.fasting, { "2026-03-01": "fasted" });
    await applyRemoteBlob("fasting", { value: { "2026-03-02": "fasted" } }, T1);
    await writeJSON(DB_KEYS.fasting, { "2026-03-01": "fasted", "2026-03-05": "fasted" });
    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({
      "2026-03-01": "fasted",
      "2026-03-02": "fasted",
      "2026-03-05": "fasted",
    });
  });
});

describe("reloadEntity retries", () => {
  it("reloads again when the store wrote the key during the reload", async () => {
    let calls = 0;
    const reload = jest.fn(async () => {
      calls += 1;
      if (calls === 1) await writeJSON(DB_KEYS.khatm, { ayahsRead: calls });
    });
    patchEntity("khatm", { reload });
    await reloadBlobStores(["khatm"]);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("gives up after three attempts", async () => {
    const reload = jest.fn(async () => {
      await writeJSON(DB_KEYS.khatm, { ayahsRead: 1 });
    });
    patchEntity("khatm", { reload });
    await reloadBlobStores(["khatm"]);
    expect(reload).toHaveBeenCalledTimes(3);
  });
});

describe("merge holds", () => {
  it("a throwing merge keeps local, parks the remote as an error and pauses pushes", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, DAY_A);
    patchEntity("voluntary_fasting", {
      merge: () => {
        throw new Error("bad shape");
      },
    });

    await expect(applyRemoteBlob("voluntary_fasting", { value: DAY_B }, T2)).resolves.toBe(false);
    expect(await readJSON(DB_KEYS.voluntaryFasting, null)).toEqual(DAY_A);
    expect(await readBlobHold("voluntary_fasting")).toEqual({
      value: DAY_B,
      updatedAt: T2,
      reason: "error",
    });

    // Still failing: the push skips the entity and the hold is left as is.
    expect(recordOf(await buildBlobRecords(T3), "voluntary_fasting")).toBeUndefined();
    expect((await readBlobHold("voluntary_fasting"))?.updatedAt).toBe(T2);
  });

  it("a held merge goes to the entity's own stash instead of the generic hold", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, DAY_A);
    const stash = jest.fn(async () => undefined);
    patchEntity("voluntary_fasting", {
      merge: (local: unknown) => heldMerge(local, "overflow", 1),
      stash,
    });
    await applyRemoteBlob("voluntary_fasting", { value: DAY_B }, T2);
    expect(stash).toHaveBeenCalledWith(DAY_B, T2);
    expect(await readBlobHold("voluntary_fasting")).toBeNull();
  });

  it("a clean merge releases through the entity's own releaseHold", async () => {
    const releaseHold = jest.fn(async () => undefined);
    patchEntity("voluntary_fasting", {
      merge: (local: unknown, remote: unknown) => ({ ...(local as object), ...(remote as object) }),
      releaseHold,
    });
    await writeJSON(DB_KEYS.voluntaryFasting, DAY_A);
    await expect(applyRemoteBlob("voluntary_fasting", { value: DAY_B }, T2)).resolves.toBe(true);
    expect(releaseHold).toHaveBeenCalledWith(T2);
    expect(await readJSON(DB_KEYS.voluntaryFasting, null)).toEqual({ ...DAY_A, ...DAY_B });
  });

  it("a custom pushPaused check decides whether the entity is pushed", async () => {
    await writeJSON(DB_KEYS.khatm, { ayahsRead: 3 });
    const pushPaused = jest.fn(async () => true);
    patchEntity("khatm", { pushPaused });
    expect(recordOf(await buildBlobRecords(T1), "khatm")).toBeUndefined();

    pushPaused.mockResolvedValue(false);
    expect(recordOf(await buildBlobRecords(T1), "khatm")).toBeDefined();
  });

  it("updates the parked pending count when a retry still doesn't fit", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, DAY_A);
    await setBlobHold("voluntary_fasting", {
      value: DAY_B,
      updatedAt: T1,
      reason: "overflow",
      pending: 3,
    });
    patchEntity("voluntary_fasting", {
      merge: (local: unknown) => heldMerge(local, "overflow", 5),
    });
    expect(recordOf(await buildBlobRecords(T2), "voluntary_fasting")).toBeUndefined();
    expect(await readBlobHold("voluntary_fasting")).toEqual({
      value: DAY_B,
      updatedAt: T1,
      reason: "overflow",
      pending: 5,
    });
  });
});

describe("applyRemoteBlob redoes the merge after an unlocked local write (H1)", () => {
  it("re-reads and merges again once when a write slipped in", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, DAY_A);
    const edit = { "2026-07-03": { status: "fasted", updatedAt: T3 } };
    let calls = 0;
    const merge = jest.fn(async (local: unknown, remote: unknown) => {
      calls += 1;
      if (calls === 1) await writeJSON(DB_KEYS.voluntaryFasting, { ...DAY_A, ...edit });
      return { ...(local as object), ...(remote as object) };
    });
    patchEntity("voluntary_fasting", { merge });

    await applyRemoteBlob("voluntary_fasting", { value: DAY_B }, T2);
    expect(merge).toHaveBeenCalledTimes(2);
    expect(await readJSON(DB_KEYS.voluntaryFasting, null)).toEqual({
      ...DAY_A,
      ...edit,
      ...DAY_B,
    });
  });

  it("writes on the third attempt even if writes keep landing", async () => {
    await writeJSON(DB_KEYS.voluntaryFasting, DAY_A);
    const merge = jest.fn(async (local: unknown, remote: unknown) => {
      await writeJSON(DB_KEYS.voluntaryFasting, local);
      return { ...(local as object), ...(remote as object) };
    });
    patchEntity("voluntary_fasting", { merge });

    await applyRemoteBlob("voluntary_fasting", { value: DAY_B }, T2);
    expect(merge).toHaveBeenCalledTimes(3);
    expect(await readJSON(DB_KEYS.voluntaryFasting, null)).toEqual({ ...DAY_A, ...DAY_B });
  });
});

describe("union fallback for values that aren't item-shaped", () => {
  it("takes the remote when there is no local value", async () => {
    await applyRemoteBlob("tours_seen", { value: [{ id: "a" }] }, T1);
    expect(await readJSON(DB_KEYS.toursSeen, null)).toEqual([{ id: "a" }]);
  });

  it("takes the remote when the local list is empty", async () => {
    await writeJSON(DB_KEYS.toursSeen, []);
    await applyRemoteBlob("tours_seen", { value: [{ id: "a" }] }, T1);
    expect(await readJSON(DB_KEYS.toursSeen, null)).toEqual([{ id: "a" }]);
  });

  it("keeps local when the record carries no value", async () => {
    await writeJSON(DB_KEYS.toursSeen, [{ id: "a" }]);
    await applyRemoteBlob("tours_seen", {}, T1);
    expect(await readJSON(DB_KEYS.toursSeen, null)).toEqual([{ id: "a" }]);
  });

  it("keeps local when the remote list is empty", async () => {
    await writeJSON(DB_KEYS.toursSeen, [{ id: "a" }]);
    await applyRemoteBlob("tours_seen", { value: [] }, T1);
    expect(await readJSON(DB_KEYS.toursSeen, null)).toEqual([{ id: "a" }]);
  });

  it("de-duplicates mixed number / string / object lists", async () => {
    await writeJSON(DB_KEYS.toursSeen, [1, { id: "a" }]);
    await applyRemoteBlob("tours_seen", { value: [1, "x", { id: "a" }] }, T1);
    expect(await readJSON(DB_KEYS.toursSeen, null)).toEqual([1, { id: "a" }, "x"]);
  });

  it("merges maps whose members disagree in shape, local keys winning", async () => {
    await writeJSON(DB_KEYS.quranGuideProgress, { topics: ["t1"] });
    await applyRemoteBlob(
      "quran_guide_progress",
      { value: { topics: { t2: true }, extra: 1 } },
      T1,
    );
    expect(await readJSON(DB_KEYS.quranGuideProgress, null)).toEqual({
      topics: ["t1"],
      extra: 1,
    });
  });

  it("takes the remote when the local value is a primitive", async () => {
    await writeJSON(DB_KEYS.toursSeen, 5);
    await applyRemoteBlob("tours_seen", { value: { legacy: true } }, T1);
    expect(await readJSON(DB_KEYS.toursSeen, null)).toEqual({ legacy: true });
  });
});
