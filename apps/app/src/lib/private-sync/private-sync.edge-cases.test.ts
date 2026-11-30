import type { PrayerLog } from "@munib-tracker/shared/types";

import { DB_KEYS } from "@/db/keys";
import { PrayerRepository } from "@/db/repositories/prayer-repository";
import { PreferencesRepository } from "@/db/repositories/preferences-repository";
import { readJSON, writeJSON } from "@/db/store";
import type { KhushuEntry } from "@/lib/khushu";
import { putItem } from "@/lib/vault/doc-merge";
import * as vaultModule from "@/lib/vault/vault";
import { khushuStore } from "@/stores/khushu-store";
import { preferencesStore } from "@/stores/preferences-store";
import { trackerStore } from "@/stores/tracker-store";
import { resetVaultTestState } from "@/test-support/mocks/vault";

import {
  EXCUSED_ACTIVE_ID,
  excusedDayId,
  excusedMirror,
  itemFingerprint,
  type KhushuItem,
  khushuMirror,
  planMirrorReconcile,
  reconcileVaultMirror,
  UNKNOWN_LOCAL,
  type VaultMirror,
} from "./index";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

const T0 = "2026-11-20T00:00:00.000Z";
const T1 = "2026-11-21T00:00:00.000Z";

type Item = { text: string };
const empty = { v: 1 as const, items: {} };

function fakeMirror(local: Record<string, Item | typeof UNKNOWN_LOCAL> = {}) {
  const applyToLocal = jest.fn(async (_changes: Record<string, Item | null>) => undefined);
  const mirror: VaultMirror<Item> = {
    docId: "khushu",
    readLocal: async () => ({ ...local }),
    applyToLocal,
  };
  return { mirror, applyToLocal };
}

function log(overrides: Partial<PrayerLog>): PrayerLog {
  return {
    id: "p",
    prayerId: "fajr",
    date: "2026-11-19",
    status: "pending",
    updatedAt: T0,
    source: "manual",
    ...overrides,
  } as PrayerLog;
}

beforeEach(resetVaultTestState);
afterEach(() => {
  jest.restoreAllMocks();
});

describe("itemFingerprint", () => {
  it("fingerprints null, undefined and primitives", () => {
    expect(itemFingerprint(null)).toBe("null");
    expect(itemFingerprint(undefined)).toBe("null");
    expect(itemFingerprint(7)).toBe("7");
    expect(itemFingerprint("x")).toBe('"x"');
  });

  it("is key-order independent, drops undefined fields and vault metadata, and keeps arrays", () => {
    const a = itemFingerprint({
      id: "1",
      updatedAt: T0,
      deletedAt: T1,
      list: [2, { b: 1, a: null }],
      skip: undefined,
    });
    expect(a).toBe('{"list":[2,{"a":null,"b":1}]}');
    expect(itemFingerprint({ list: [2, { a: null, b: 1 }] })).toBe(a);
  });
});

describe("planMirrorReconcile edge rules", () => {
  it("keeps the agreed base for an unknown local item the doc no longer holds", () => {
    const plan = planMirrorReconcile<Item>(
      empty,
      { kept: UNKNOWN_LOCAL, fresh: UNKNOWN_LOCAL },
      { kept: "fp-kept" },
      T1,
    );
    expect(plan).toMatchObject({ pushed: 0, toLocal: {}, nextBase: { kept: "fp-kept" } });
    expect(plan.nextBase).not.toHaveProperty("fresh");
  });

  it("applies a doc tombstone to local when local is unchanged since the base", () => {
    const doc = { v: 1 as const, items: { a: { id: "a", updatedAt: T1, deletedAt: T1 } } };
    const fp = itemFingerprint({ text: "x" });
    const plan = planMirrorReconcile<Item>(
      doc as unknown as typeof empty,
      { a: { text: "x" } },
      { a: fp },
      T1,
    );
    expect(plan.toLocal).toEqual({ a: null });
    expect(plan.nextBase).toEqual({});
    expect(plan.pushed).toBe(0);
  });

  it("lets a locally changed item win when docWins declines", () => {
    const doc = putItem(empty, "a", { text: "remote" }, T0);
    const docWins = jest.fn(() => false);
    const plan = planMirrorReconcile<Item>(doc, { a: { text: "local" } }, {}, T1, docWins);
    expect(docWins).toHaveBeenCalledWith({ text: "local" }, { text: "remote" });
    expect(plan.pushed).toBe(1);
    expect(plan.toLocal).toEqual({});
  });
});

describe("reconcileVaultMirror guards", () => {
  it("is skipped when the vault-sync check rejects", async () => {
    jest.spyOn(vaultModule, "canSyncVaultDocs").mockRejectedValue(new Error("keychain"));
    const { mirror, applyToLocal } = fakeMirror({ a: { text: "x" } });
    await expect(reconcileVaultMirror(mirror, T1)).resolves.toEqual({ pushed: 0, applied: 0 });
    expect(applyToLocal).not.toHaveBeenCalled();
  });

  it("is skipped when the doc update fails (and leaves the base untouched)", async () => {
    jest.spyOn(vaultModule, "canSyncVaultDocs").mockResolvedValue(true);
    jest.spyOn(vaultModule, "update").mockRejectedValue(new Error("cannot decrypt"));
    const { mirror, applyToLocal } = fakeMirror({ a: { text: "x" } });
    await expect(reconcileVaultMirror(mirror, T1)).resolves.toEqual({ pushed: 0, applied: 0 });
    expect(applyToLocal).not.toHaveBeenCalled();
    await expect(readJSON(DB_KEYS.vaultMirrorBase, null)).resolves.toBeNull();
  });

  it("is skipped when the doc update never ran the planner", async () => {
    jest.spyOn(vaultModule, "canSyncVaultDocs").mockResolvedValue(true);
    jest.spyOn(vaultModule, "update").mockResolvedValue(undefined as never);
    const { mirror } = fakeMirror({ a: { text: "x" } });
    await expect(reconcileVaultMirror(mirror, T1)).resolves.toEqual({ pushed: 0, applied: 0 });
    await expect(readJSON(DB_KEYS.vaultMirrorBase, null)).resolves.toBeNull();
  });

  it("stamps pushes with the current time when no timestamp is given", async () => {
    jest.useFakeTimers({ now: new Date(T1), doNotFake: ["nextTick", "setImmediate"] });
    try {
      jest.spyOn(vaultModule, "canSyncVaultDocs").mockResolvedValue(true);
      const update = jest
        .spyOn(vaultModule, "update")
        .mockImplementation(async (_id, mutate, _now) => mutate(empty as never) as never);
      const { mirror } = fakeMirror({ a: { text: "x" } });
      await expect(reconcileVaultMirror(mirror)).resolves.toEqual({ pushed: 1, applied: 0 });
      expect(update).toHaveBeenCalledWith("khushu", expect.any(Function), T1);
      await expect(readJSON(DB_KEYS.vaultMirrorBase, {})).resolves.toEqual({
        khushu: { a: itemFingerprint({ text: "x" }) },
      });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("excusedMirror", () => {
  function stubLocal(activeExcusedReason: unknown, logs: PrayerLog[]) {
    jest
      .spyOn(PreferencesRepository, "get")
      .mockResolvedValue({ activeExcusedReason } as Awaited<
        ReturnType<typeof PreferencesRepository.get>
      >);
    jest.spyOn(PrayerRepository, "getAll").mockResolvedValue(logs);
  }

  it("reads only excused logs; a reasonless day stays unknown, a reason on any log wins", async () => {
    stubLocal(undefined, [
      log({ date: "2026-11-01", isExcused: false, excusedReason: "hayd" }),
      log({ date: "2026-11-02", isExcused: true }),
      log({ date: "2026-11-02", prayerId: "dhuhr", isExcused: true }),
      log({ date: "2026-11-03", isExcused: true }),
      log({ date: "2026-11-03", prayerId: "dhuhr", isExcused: true, excusedReason: "nifas" }),
    ]);
    await expect(excusedMirror.readLocal()).resolves.toEqual({
      [excusedDayId("2026-11-02")]: UNKNOWN_LOCAL,
      [excusedDayId("2026-11-03")]: { reason: "nifas" },
    });
  });

  it("reads an explicit resume (null) as an active item", async () => {
    stubLocal(null, []);
    await expect(excusedMirror.readLocal()).resolves.toEqual({
      [EXCUSED_ACTIVE_ID]: { reason: null },
    });
  });

  it("clears the active period on a delete and refreshes ready stores", async () => {
    const patch = jest
      .spyOn(PreferencesRepository, "patchLocal")
      .mockResolvedValue(undefined as never);
    const setReasons = jest.spyOn(PrayerRepository, "setExcusedReasonsLocal");
    const refreshFromDb = jest.fn(async () => undefined);
    const refresh = jest.fn(async () => undefined);
    jest
      .spyOn(preferencesStore, "getState")
      .mockReturnValue({ ...preferencesStore.getState(), isReady: true, refreshFromDb });
    jest
      .spyOn(trackerStore, "getState")
      .mockReturnValue({ ...trackerStore.getState(), isReady: true, refresh });

    await excusedMirror.applyToLocal({
      [EXCUSED_ACTIVE_ID]: null,
      [excusedDayId("2026-11-04")]: { reason: null },
      unrelated: { reason: "hayd" },
    });

    expect(patch).toHaveBeenCalledWith({ activeExcusedReason: null });
    expect(setReasons).not.toHaveBeenCalled();
    expect(refreshFromDb).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes the tracker when only day reasons changed", async () => {
    const patch = jest.spyOn(PreferencesRepository, "patchLocal");
    jest.spyOn(PrayerRepository, "setExcusedReasonsLocal").mockResolvedValue(2);
    const refreshFromDb = jest.fn(async () => undefined);
    const refresh = jest.fn(async () => undefined);
    jest
      .spyOn(preferencesStore, "getState")
      .mockReturnValue({ ...preferencesStore.getState(), isReady: true, refreshFromDb });
    jest
      .spyOn(trackerStore, "getState")
      .mockReturnValue({ ...trackerStore.getState(), isReady: true, refresh });

    await excusedMirror.applyToLocal({ [excusedDayId("2026-11-05")]: { reason: "hayd" } });

    expect(PrayerRepository.setExcusedReasonsLocal).toHaveBeenCalledWith({ "2026-11-05": "hayd" });
    expect(patch).not.toHaveBeenCalled();
    expect(refreshFromDb).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("leaves the tracker alone when no day reason was written", async () => {
    jest.spyOn(PrayerRepository, "setExcusedReasonsLocal").mockResolvedValue(0);
    const refresh = jest.fn(async () => undefined);
    jest
      .spyOn(trackerStore, "getState")
      .mockReturnValue({ ...trackerStore.getState(), isReady: true, refresh });

    await excusedMirror.applyToLocal({ [excusedDayId("2026-11-06")]: { reason: "hayd" } });

    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("khushuMirror", () => {
  const entry = (updatedAt: string): KhushuEntry =>
    ({
      id: "k",
      date: "2026-11-19",
      prayerId: "fajr",
      rating: 3,
      createdAt: T0,
      updatedAt,
    }) as KhushuEntry;

  it("reads an empty journal when the stored map is null, and skips malformed entries", async () => {
    await writeJSON(DB_KEYS.khushuJournal, null);
    await expect(khushuMirror.readLocal()).resolves.toEqual({});

    await writeJSON(DB_KEYS.khushuJournal, { a: entry(T0), b: null, c: "broken" });
    await expect(khushuMirror.readLocal()).resolves.toEqual({ a: { entry: entry(T0) } });
  });

  it("writes and deletes journal entries, reloading a ready store", async () => {
    await writeJSON(DB_KEYS.khushuJournal, { gone: entry(T0) });
    const load = jest.fn(async () => undefined);
    jest
      .spyOn(khushuStore, "getState")
      .mockReturnValue({ ...khushuStore.getState(), isReady: true, load });

    await khushuMirror.applyToLocal({ gone: null, kept: { entry: entry(T1) } });

    await expect(readJSON(DB_KEYS.khushuJournal, {})).resolves.toEqual({ kept: entry(T1) });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("lets the doc win only with a newer entry", () => {
    const docWins = khushuMirror.docWins as (a: KhushuItem, b: KhushuItem) => boolean;
    expect(docWins({ entry: entry(T0) }, { entry: entry(T1) })).toBe(true);
    expect(docWins({ entry: entry(T1) }, { entry: entry(T0) })).toBe(false);
    expect(docWins({} as KhushuItem, {} as KhushuItem)).toBe(false);
    expect(
      docWins({ entry: { ...entry(T0), updatedAt: undefined } } as never, {
        entry: entry(T0),
      }),
    ).toBe(true);
  });
});
