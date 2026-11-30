import {
  fingerprint,
  ITEM_TOMBSTONE_TTL_MS,
  type ItemMeta,
  type ItemState,
  mergeItems,
  rebaseValue,
  refreshItemState,
  stableStringify,
} from "./blob-items";

const T0 = "2026-07-01T00:00:00.000Z";
const T1 = "2026-07-02T00:00:00.000Z";
const T2 = "2026-07-03T00:00:00.000Z";
const T3 = "2026-07-04T00:00:00.000Z";
const NOW = "2026-07-10T00:00:00.000Z";

const EMPTY_STATE: ItemState = { items: {}, del: {} };

function stateOf(items: Record<string, [unknown, string]>, del: Record<string, string> = {}) {
  const out: ItemState = { items: {}, del };
  for (const [key, [value, at]] of Object.entries(items))
    out.items[key] = { f: fingerprint(value), at };
  return out;
}

function meta(at: Record<string, string>, del: Record<string, string> = {}): ItemMeta {
  return { v: 1, at, del };
}

function merge(input: {
  local: unknown;
  state?: ItemState;
  remote: unknown;
  remoteMeta?: ItemMeta | null;
  remoteUpdatedAt?: string;
}) {
  return mergeItems({
    state: EMPTY_STATE,
    remoteMeta: null,
    remoteUpdatedAt: T1,
    depth: 1,
    nowIso: NOW,
    ...input,
  });
}

describe("stableStringify", () => {
  it("serializes undefined (and other non-JSON values) as null", () => {
    expect(stableStringify(undefined)).toBe("null");
    expect(stableStringify([undefined, 1])).toBe("[null,1]");
  });

  it("does not depend on object key order", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(
      stableStringify({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});

describe("refreshItemState", () => {
  it("refuses a map whose keys contain the internal separator", () => {
    expect(refreshItemState(undefined, { "a\u001fb": true }, 1, NOW, T0)).toBeNull();
  });
});

describe("mergeItems: empty sides", () => {
  it.each<[string, unknown, unknown, unknown]>([
    ["two empty lists stay a list", [], [], []],
    ["a missing local value takes the remote's empty list", null, [], []],
    ["two empty maps stay a map", {}, {}, {}],
    ["nothing on either side is a map", null, undefined, {}],
  ])("%s", (_label, local, remote, expected) => {
    expect(merge({ local, remote })?.value).toEqual(expected);
  });

  it("takes every remote item into an empty local value", () => {
    const result = merge({ local: null, remote: ["a", "b"] });
    expect(result?.value).toEqual(["a", "b"]);
    expect(Object.keys(result?.state.items ?? {})).toEqual(["a", "b"]);
  });
});

describe("mergeItems: dated remote items", () => {
  it("stamps an item missing from the remote's metadata with the record's time", () => {
    const result = merge({
      local: {},
      remote: { Mon: "fasted" },
      remoteMeta: meta({}),
      remoteUpdatedAt: T2,
    });

    expect(result?.value).toEqual({ Mon: "fasted" });
    expect(result?.state.items.Mon?.at).toBe(T2);
  });

  it("keeps the local stamp when the same value arrives with an older one", () => {
    const result = merge({
      local: { Mon: "fasted" },
      state: stateOf({ Mon: ["fasted", T2] }),
      remote: { Mon: "fasted" },
      remoteMeta: meta({ Mon: T1 }),
    });

    expect(result?.state.items.Mon?.at).toBe(T2);
  });

  it("moves the stamp forward when the same value arrives with a newer one", () => {
    const result = merge({
      local: { Mon: "fasted" },
      state: stateOf({ Mon: ["fasted", T1] }),
      remote: { Mon: "fasted" },
      remoteMeta: meta({ Mon: T3 }),
    });

    expect(result?.state.items.Mon?.at).toBe(T3);
    expect(result?.value).toEqual({ Mon: "fasted" });
  });
});

describe("mergeItems: remote tombstones", () => {
  it("keeps a local item set after the remote removed it", () => {
    const result = merge({
      local: { Mon: "fasted" },
      state: stateOf({ Mon: ["fasted", T2] }),
      remote: {},
      remoteMeta: meta({}, { Mon: T1 }),
    });

    expect(result?.value).toEqual({ Mon: "fasted" });
    expect(result?.state.del.Mon).toBeUndefined();
  });

  it("removes a local item the remote removed later", () => {
    const result = merge({
      local: { Mon: "fasted", Tue: "fasted" },
      state: stateOf({ Mon: ["fasted", T1], Tue: ["fasted", T1] }),
      remote: { Tue: "fasted" },
      remoteMeta: meta({ Tue: T1 }, { Mon: T2 }),
    });

    expect(result?.value).toEqual({ Tue: "fasted" });
    expect(result?.state.del.Mon).toBe(T2);
  });

  it("remembers a tombstone for an item this device never had, to pass it on", () => {
    const result = merge({
      local: { Tue: "fasted" },
      state: stateOf({ Tue: ["fasted", T1] }),
      remote: { Tue: "fasted" },
      remoteMeta: meta({ Tue: T1 }, { Mon: T2 }),
    });

    expect(result?.value).toEqual({ Tue: "fasted" });
    expect(result?.state.del).toEqual({ Mon: T2 });
  });

  it("moves an older local tombstone forward, but never back", () => {
    const newer = merge({
      local: {},
      state: { items: {}, del: { Mon: T1 } },
      remote: {},
      remoteMeta: meta({}, { Mon: T2 }),
    });
    expect(newer?.state.del.Mon).toBe(T2);

    const older = merge({
      local: {},
      state: { items: {}, del: { Mon: T3 } },
      remote: {},
      remoteMeta: meta({}, { Mon: T2 }),
    });
    expect(older?.state.del.Mon).toBe(T3);
  });

  it("ignores a remote tombstone past the retention period", () => {
    const expired = new Date(Date.parse(NOW) - ITEM_TOMBSTONE_TTL_MS - 1).toISOString();
    const result = merge({
      local: { Mon: "fasted" },
      state: stateOf({ Mon: ["fasted", "2024-01-01T00:00:00.000Z"] }),
      remote: {},
      remoteMeta: meta({}, { Mon: expired, Tue: expired }),
    });

    expect(result?.value).toEqual({ Mon: "fasted" });
    expect(result?.state.del).toEqual({});
  });

  it("ignores a tombstone for an item the same record still carries", () => {
    const result = merge({
      local: {},
      remote: { Mon: "fasted" },
      remoteMeta: meta({ Mon: T2 }, { Mon: T1 }),
    });

    expect(result?.value).toEqual({ Mon: "fasted" });
    expect(result?.state.del).toEqual({});
  });
});

describe("rebaseValue with a missing side", () => {
  it("adds the writer's new ids when there was no list before the merge", () => {
    expect(rebaseValue(null, ["a"], ["b"])).toEqual(["b", "a"]);
  });

  it("removes the writer's dropped ids when the writer cleared the list", () => {
    expect(rebaseValue(["a"], null, ["a", "b"])).toEqual(["b"]);
  });

  it("keeps only the writer's additions when the merge left nothing", () => {
    expect(rebaseValue(["a"], ["a", "c"], null)).toEqual(["c"]);
  });

  it("applies the writer's map keys when there was no map before the merge", () => {
    expect(rebaseValue(null, { a: 1 }, { b: 2 })).toEqual({ b: 2, a: 1 });
  });

  it("drops every key the writer had when the writer's map is gone", () => {
    expect(rebaseValue({ a: 1 }, null, { a: 1, b: 2 })).toEqual({ b: 2 });
  });

  it("keeps the writer's map changes when the merge left nothing", () => {
    expect(rebaseValue({ a: 1 }, { a: 1, c: 3 }, null)).toEqual({ c: 3 });
  });

  it("does not bring back a key the merge removed and the writer left alone", () => {
    expect(rebaseValue({ a: 1, b: 2 }, { a: 1, b: 3 }, { b: 2 })).toEqual({ b: 3 });
  });
});
