import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";

import {
  type BlobHoldEntry,
  clearBlobHold,
  heldMerge,
  isHeldMerge,
  onBlobHoldChange,
  readBlobHold,
  setBlobHold,
} from "./blob-hold";

const T1 = "2026-07-01T00:00:00.000Z";
const T2 = "2026-07-02T00:00:00.000Z";
const T3 = "2026-07-03T00:00:00.000Z";

function hold(updatedAt: string, overrides: Partial<BlobHoldEntry> = {}): BlobHoldEntry {
  return { value: { at: updatedAt }, updatedAt, reason: "overflow", ...overrides };
}

const unsubscribers: Array<() => void> = [];
function listen(): jest.Mock {
  const listener = jest.fn();
  unsubscribers.push(onBlobHoldChange(listener));
  return listener;
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

afterEach(() => {
  for (const off of unsubscribers.splice(0)) off();
});

describe("readBlobHold", () => {
  it("returns null when nothing is parked", async () => {
    expect(await readBlobHold("ayah_notes")).toBeNull();
  });

  it.each([
    ["an array", [hold(T1)]],
    ["a string", "corrupt"],
    ["null", null],
  ])("treats a stored %s as an empty hold map", async (_label, raw) => {
    await writeJSON(DB_KEYS.blobSyncHold, raw);
    expect(await readBlobHold("0")).toBeNull();
  });
});

describe("setBlobHold", () => {
  it("parks an entry and notifies listeners", async () => {
    const listener = listen();
    await setBlobHold("ayah_notes", hold(T1, { pending: 3 }));
    expect(await readBlobHold("ayah_notes")).toEqual(hold(T1, { pending: 3 }));
    expect(listener).toHaveBeenCalledWith("ayah_notes");
  });

  it("replaces an older hold but keeps a newer one", async () => {
    await setBlobHold("ayah_notes", hold(T2));
    const listener = listen();

    await setBlobHold("ayah_notes", hold(T1, { reason: "error" }));
    expect(await readBlobHold("ayah_notes")).toEqual(hold(T2));
    expect(listener).not.toHaveBeenCalled();

    await setBlobHold("ayah_notes", hold(T3));
    expect(await readBlobHold("ayah_notes")).toEqual(hold(T3));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps other entities' holds", async () => {
    await setBlobHold("a", hold(T1));
    await setBlobHold("b", hold(T2));
    expect(await readJSON(DB_KEYS.blobSyncHold, {})).toEqual({ a: hold(T1), b: hold(T2) });
  });

  it("a throwing listener doesn't stop the others", async () => {
    unsubscribers.push(
      onBlobHoldChange(() => {
        throw new Error("faulty");
      }),
    );
    const listener = listen();
    await expect(setBlobHold("a", hold(T1))).resolves.toBeUndefined();
    expect(listener).toHaveBeenCalledWith("a");
  });

  it("an unsubscribed listener is not called", async () => {
    const listener = jest.fn();
    const off = onBlobHoldChange(listener);
    off();
    await setBlobHold("a", hold(T1));
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("clearBlobHold", () => {
  it("is a no-op (no notification) when nothing is held", async () => {
    const listener = listen();
    await clearBlobHold("a");
    expect(listener).not.toHaveBeenCalled();
  });

  it("releases unconditionally without upTo, leaving other entities", async () => {
    await setBlobHold("a", hold(T3));
    await setBlobHold("b", hold(T1));
    const listener = listen();
    await clearBlobHold("a");
    expect(await readBlobHold("a")).toBeNull();
    expect(await readBlobHold("b")).toEqual(hold(T1));
    expect(listener).toHaveBeenCalledWith("a");
  });

  it("with upTo keeps a newer hold and releases one at or before it", async () => {
    await setBlobHold("a", hold(T2));
    const listener = listen();

    await clearBlobHold("a", T1);
    expect(await readBlobHold("a")).toEqual(hold(T2));
    expect(listener).not.toHaveBeenCalled();

    await clearBlobHold("a", T2);
    expect(await readBlobHold("a")).toBeNull();
    expect(listener).toHaveBeenCalledWith("a");
  });
});

describe("heldMerge / isHeldMerge", () => {
  it("defaults the reason to overflow", () => {
    expect(heldMerge({ x: 1 })).toEqual({
      __held: true,
      value: { x: 1 },
      reason: "overflow",
      pending: undefined,
    });
  });

  it("carries an explicit reason and pending count", () => {
    expect(heldMerge(null, "error", 4)).toEqual({
      __held: true,
      value: null,
      reason: "error",
      pending: 4,
    });
  });

  it.each([
    [heldMerge(1), true],
    [{ __held: false }, false],
    [{ value: 1 }, false],
    [null, false],
    [undefined, false],
    ["held", false],
  ])("isHeldMerge(%p) → %p", (value, expected) => {
    expect(isHeldMerge(value)).toBe(expected);
  });
});
