import {
  ITEM_TOMBSTONE_TTL_MS,
  type ItemDepth,
  type ItemState,
  mergeItems,
  parseItemMeta,
  rebaseValue,
  refreshItemState,
  toItemMeta,
} from "./blob-items";

const T0 = "2026-07-01T00:00:00.000Z";
const T1 = "2026-07-02T00:00:00.000Z";
const T2 = "2026-07-03T00:00:00.000Z";
const T3 = "2026-07-04T00:00:00.000Z";

/**
 * One device: its stored value plus what blob-sync keeps about its items.
 * `edit` is a store write, `push` what the device sends, `pull` a merge.
 */
function device(depth: ItemDepth = 1) {
  let value: unknown = null;
  let state: ItemState | undefined;
  const look = (nowIso: string) => {
    state = refreshItemState(state, value, depth, nowIso, nowIso) ?? state;
  };
  return {
    get value() {
      return value;
    },
    edit(next: unknown) {
      value = next;
    },
    push(nowIso: string) {
      look(nowIso);
      return {
        data: { value, itemMeta: toItemMeta(state as ItemState) } as Record<string, unknown>,
        updatedAt: nowIso,
      };
    },
    pull(record: { data: Record<string, unknown>; updatedAt: string }, nowIso: string) {
      look(nowIso);
      const merged = mergeItems({
        local: value,
        state: state as ItemState,
        remote: record.data.value,
        remoteMeta: parseItemMeta(record.data),
        remoteUpdatedAt: record.updatedAt,
        depth,
        nowIso,
      });
      if (!merged) throw new Error("not item-shaped");
      value = merged.value;
      state = merged.state;
    },
  };
}

/** What a build from before per-item merge pushes: the value, nothing else. */
const legacy = (value: unknown, updatedAt: string) => ({ data: { value }, updatedAt });

describe("per-item blob merge (MOB-Q-3)", () => {
  it("a cleared fasting day stays cleared on the other device and does not bounce back", () => {
    const phone = device();
    const tablet = device();
    phone.edit({ Mon: "fasted", Tue: "fasted" });
    tablet.pull(phone.push(T0), T0);

    // The phone clears Tuesday.
    phone.edit({ Mon: "fasted" });
    tablet.pull(phone.push(T1), T1);
    expect(tablet.value).toEqual({ Mon: "fasted" });

    // The tablet's next edit goes back to the phone without resurrecting Tuesday.
    tablet.edit({ Mon: "fasted", Wed: "fasted" });
    phone.pull(tablet.push(T2), T2);
    expect(phone.value).toEqual({ Mon: "fasted", Wed: "fasted" });
  });

  it("clearing everything reaches the other device", () => {
    const phone = device();
    const tablet = device();
    phone.edit({ Mon: "fasted", Tue: "missed" });
    tablet.pull(phone.push(T0), T0);

    phone.edit({});
    tablet.pull(phone.push(T1), T1);

    expect(tablet.value).toEqual({});
  });

  it("an un-tick wins over an older tick, and a newer tick wins over an un-tick", () => {
    const phone = device();
    const tablet = device();
    phone.edit(["wudu", "qiyam"]);
    tablet.pull(phone.push(T0), T0);

    // Un-ticked on the tablet at T1; the phone still pushes its old tick at T2.
    tablet.edit(["wudu"]);
    const fromTablet = tablet.push(T1);
    phone.edit(["wudu", "qiyam", "ruku"]);
    tablet.pull(phone.push(T2), T2);
    expect(tablet.value).toEqual(["wudu", "ruku"]);
    phone.pull(fromTablet, T2);
    expect(phone.value).toEqual(["wudu", "ruku"]);

    // Ticked again on the phone later: that is newer than the un-tick.
    phone.edit(["wudu", "ruku", "qiyam"]);
    tablet.pull(phone.push(T3), T3);
    expect(tablet.value).toEqual(["wudu", "ruku", "qiyam"]);
  });

  it("a changed status follows the later edit instead of the local copy", () => {
    const phone = device();
    const tablet = device();
    phone.edit({ Mon: "fasted" });
    tablet.pull(phone.push(T0), T0);

    phone.edit({ Mon: "missed" });
    tablet.pull(phone.push(T1), T1);

    expect(tablet.value).toEqual({ Mon: "missed" });
  });

  it("converges whichever device merges first, including edits stamped the same instant", () => {
    const a = device();
    const b = device();
    a.edit({ Mon: "fasted", Tue: "fasted" });
    b.pull(a.push(T0), T0);

    a.edit({ Mon: "missed" }); // Tue removed, Mon changed
    b.edit({ Mon: "exempt", Tue: "fasted", Wed: "fasted" });
    const fromA = a.push(T1);
    const fromB = b.push(T1);
    a.pull(fromB, T2);
    b.pull(fromA, T2);

    expect(a.value).toEqual(b.value);
    // One more exchange changes nothing.
    const again = a.push(T3);
    b.pull(again, T3);
    expect(b.value).toEqual(a.value);
  });

  it("merges the lists inside an object and keeps empty lists in place", () => {
    const phone = device(2);
    const tablet = device(2);
    phone.edit({ completedTopicIds: ["a", "b"], completedApplyChallengeIds: ["x"] });
    tablet.pull(phone.push(T0), T0);

    phone.edit({ completedTopicIds: ["a"], completedApplyChallengeIds: [] });
    tablet.edit({ completedTopicIds: ["a", "b", "c"], completedApplyChallengeIds: ["x"] });
    tablet.pull(phone.push(T1), T1);

    expect(tablet.value).toEqual({ completedTopicIds: ["a", "c"], completedApplyChallengeIds: [] });
  });

  it("merges daily flags one flag at a time", () => {
    const phone = device(2);
    const tablet = device(2);
    phone.edit({ "2026-07-01": { tawbah: true } });
    tablet.pull(phone.push(T0), T0);

    phone.edit({ "2026-07-01": { tawbah: false } });
    tablet.edit({ "2026-07-01": { tawbah: true, charity: true } });
    tablet.pull(phone.push(T1), T1);

    expect(tablet.value).toEqual({ "2026-07-01": { tawbah: false, charity: true } });
  });

  describe("records from a build without item metadata", () => {
    it("adds its new items and keeps the local value of a shared one", () => {
      const tablet = device();
      tablet.edit({ day: "fasted", local: "fasted" });
      tablet.push(T0);

      tablet.pull(legacy({ day: "missed", remote: "missed" }, T1), T1);

      expect(tablet.value).toEqual({ day: "fasted", local: "fasted", remote: "missed" });
    });

    it("does not treat a missing item as removed", () => {
      const tablet = device();
      tablet.edit({ Mon: "fasted", Tue: "fasted" });
      tablet.push(T0);

      tablet.pull(legacy({ Mon: "fasted" }, T1), T1);
      tablet.pull(legacy({}, T2), T2);

      expect(tablet.value).toEqual({ Mon: "fasted", Tue: "fasted" });
    });

    it("cannot resurrect an item this device removed", () => {
      const tablet = device();
      tablet.edit({ Mon: "fasted", Tue: "fasted" });
      tablet.push(T0);
      tablet.edit({ Mon: "fasted" });
      tablet.push(T1);

      // The old build still has Tuesday and sends everything it holds.
      tablet.pull(legacy({ Mon: "fasted", Tue: "fasted", Wed: "fasted" }, T2), T2);

      expect(tablet.value).toEqual({ Mon: "fasted", Wed: "fasted" });
    });

    it("what a new build pushes is still the plain value an old build reads", () => {
      const phone = device();
      phone.edit({ Mon: "fasted" });
      const record = phone.push(T0);
      expect(record.data.value).toEqual({ Mon: "fasted" });
      expect(record.data.itemMeta).toEqual({ v: 1, at: { Mon: T0 }, del: {} });
    });
  });

  it("returns null for values that are not maps or sets (the caller keeps the old rule)", () => {
    const state: ItemState = { items: {}, del: {} };
    const merge = (local: unknown, remote: unknown) =>
      mergeItems({
        local,
        state,
        remote,
        remoteMeta: null,
        remoteUpdatedAt: T1,
        depth: 1,
        nowIso: T1,
      });
    expect(merge([{ id: "a" }], [{ id: "b" }])).toBeNull();
    expect(merge(["home"], { legacy: true })).toBeNull();
    expect(refreshItemState(undefined, [{ id: "a" }], 1, T0, T0)).toBeNull();
  });

  it("ignores malformed item metadata", () => {
    expect(parseItemMeta({ value: {}, itemMeta: { v: 2, at: {}, del: {} } })).toBeNull();
    expect(parseItemMeta({ value: {}, itemMeta: { v: 1, at: { a: 1 }, del: {} } })).toBeNull();
    expect(parseItemMeta({ value: {} })).toBeNull();
  });
});

describe("refreshItemState", () => {
  it("stamps existing items with the blob's own time on the first run after the update", () => {
    const state = refreshItemState(undefined, { Mon: "fasted" }, 1, T2, T0);
    expect(state?.items.Mon?.at).toBe(T0);

    // So a removal another device made in between still wins.
    const merged = mergeItems({
      local: { Mon: "fasted" },
      state: state as ItemState,
      remote: {},
      remoteMeta: { v: 1, at: {}, del: { Mon: T1 } },
      remoteUpdatedAt: T1,
      depth: 1,
      nowIso: T2,
    });
    expect(merged?.value).toEqual({});
  });

  it("stamps only what changed and turns a missing item into a tombstone", () => {
    const first = refreshItemState(undefined, { Mon: "fasted", Tue: "fasted" }, 1, T0, T0);
    const next = refreshItemState(first ?? undefined, { Mon: "missed", Wed: "fasted" }, 1, T1, T1);
    expect(toItemMeta(next as ItemState)).toEqual({
      v: 1,
      at: { Mon: T1, Wed: T1 },
      del: { Tue: T1 },
    });
    // Nothing changed: nothing is re-stamped.
    const same = refreshItemState(next ?? undefined, { Mon: "missed", Wed: "fasted" }, 1, T2, T2);
    expect(same).toEqual(next);
  });

  it("drops tombstones after the retention period", () => {
    const first = refreshItemState(undefined, ["a", "b"], 1, T0, T0);
    const removed = refreshItemState(first ?? undefined, ["a"], 1, T1, T1);
    expect(removed?.del).toEqual({ b: T1 });
    const later = new Date(Date.parse(T1) + ITEM_TOMBSTONE_TTL_MS + 1000).toISOString();
    expect(refreshItemState(removed ?? undefined, ["a"], 1, later, later)?.del).toEqual({});
  });
});

describe("rebaseValue (a stale writer's save on top of a merged value)", () => {
  it("applies what the writer added, changed and removed, and keeps the rest of the merge", () => {
    const base = { Tue: "fasted", Thu: "fasted", Fri: "fasted" };
    const theirs = { Mon: "fasted", Tue: "fasted", Thu: "fasted", Fri: "missed" };
    const mine = { Tue: "missed", Fri: "fasted", Wed: "fasted" }; // Tue changed, Thu removed, Wed added

    expect(rebaseValue(base, mine, theirs)).toEqual({
      Mon: "fasted",
      Tue: "missed",
      Fri: "missed",
      Wed: "fasted",
    });
  });

  it("does the same for id lists", () => {
    expect(rebaseValue(["a", "b"], ["b", "c"], ["a", "b", "remote"])).toEqual(["b", "remote", "c"]);
    expect(rebaseValue([], ["c"], ["remote"])).toEqual(["remote", "c"]);
  });

  it("goes one level into nested lists and maps", () => {
    expect(
      rebaseValue(
        { topics: ["a"], date: null },
        { topics: ["a", "mine"], date: "2026-07-01" },
        { topics: ["a", "remote"], date: null },
      ),
    ).toEqual({ topics: ["a", "remote", "mine"], date: "2026-07-01" });
    expect(
      rebaseValue({ d: { x: true } }, { d: { x: false } }, { d: { x: true, y: true } }),
    ).toEqual({ d: { x: false, y: true } });
  });

  it("is a no-op for a writer that already built on the merged value", () => {
    const theirs = { Mon: "fasted", Tue: "fasted" };
    expect(rebaseValue({ Tue: "fasted" }, { ...theirs, Wed: "fasted" }, theirs)).toEqual({
      Mon: "fasted",
      Tue: "fasted",
      Wed: "fasted",
    });
  });

  it("lets the writer's copy win where there is nothing to merge", () => {
    expect(rebaseValue("a", "b", "c")).toBe("b");
    expect(rebaseValue([{ id: 1 }], [{ id: 2 }], [{ id: 3 }])).toEqual([{ id: 2 }]);
    expect(rebaseValue({ a: 1 }, { a: 1 }, { a: 2 })).toEqual({ a: 2 });
  });
});
