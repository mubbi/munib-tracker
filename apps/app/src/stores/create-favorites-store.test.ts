import AsyncStorage from "@react-native-async-storage/async-storage";
import { renderHook, waitFor } from "@testing-library/react-native";

import { readJSON, writeJSON } from "@/db/store";

import {
  createFavoritesStore,
  mergeFavoriteLists,
  reinsertFavorite,
  useEnsureFavoritesLoaded,
  useFavoritesOrder,
  useIsInFavorites,
} from "./create-favorites-store";

const STORAGE_KEY = "@test/fav_order";
const UPDATED_AT_KEY = "@test/fav_updated_at";

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe("createFavoritesStore", () => {
  it("toggles a favorite, persists the order, and stamps updatedAt", async () => {
    const api = createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);
    await api.store.getState().load();
    await api.store.getState().toggle("a");
    await api.store.getState().toggle("b");

    expect(api.store.getState().order).toEqual(["a", "b"]);
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["a", "b"]);
    expect(await readJSON<string | undefined>(UPDATED_AT_KEY, undefined)).toBeDefined();

    // Toggling again removes it.
    await api.store.getState().toggle("a");
    expect(api.store.getState().order).toEqual(["b"]);
  });

  it("restores an un-saved id at its old position (B-30)", async () => {
    const api = createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);
    await api.store.getState().load();
    await api.actions.setOrder(["a", "b", "c"]);
    await api.actions.toggle("b");
    await api.actions.restore("b", 1);
    expect(api.store.getState().order).toEqual(["a", "b", "c"]);
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["a", "b", "c"]);
    // Already back (e.g. re-saved meanwhile): no duplicate.
    await api.actions.restore("b", 0);
    expect(api.store.getState().order).toEqual(["a", "b", "c"]);
    expect(reinsertFavorite(["a"], "z", 99)).toEqual(["a", "z"]);
  });

  it("union-merges remote favorites and keeps the newer watermark", async () => {
    const api = createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);

    await api.applyRemote(["x"], "2026-07-04T10:00:00.000Z");
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["x"]);

    // Older remote still appends missing ids (union merge). The union holds "x",
    // which the server copy lacks: stamped now so the next push carries it.
    await api.applyRemote(["old"], "2026-07-04T05:00:00.000Z");
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["x", "old"]);
    const stamped = await readJSON<string>(UPDATED_AT_KEY, "");
    expect(stamped > "2026-07-04T10:00:00.000Z").toBe(true);

    // A newer remote holding every local id: no extra ids, its watermark is taken.
    await api.applyRemote(["old", "x", "y"], "2999-01-01T00:00:00.000Z");
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["x", "old", "y"]);
    expect(await readJSON<string | undefined>(UPDATED_AT_KEY, undefined)).toBe(
      "2999-01-01T00:00:00.000Z",
    );
  });

  it("does not re-stamp a union that only orders the ids differently", async () => {
    const api = createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);
    await writeJSON(STORAGE_KEY, ["a", "b"]);
    await writeJSON(UPDATED_AT_KEY, "2026-07-04T10:00:00.000Z");
    await api.applyRemote(["b", "a"], "2026-07-04T12:00:00.000Z");
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["a", "b"]);
    expect(await readJSON(UPDATED_AT_KEY, null)).toBe("2026-07-04T12:00:00.000Z");
  });

  it("a toggle before load waits for the stored list instead of replacing it", async () => {
    const api = createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);
    await writeJSON(STORAGE_KEY, ["a", "b"]);
    await api.store.getState().toggle("c");
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["a", "b", "c"]);
    expect(api.store.getState().order).toEqual(["a", "b", "c"]);
  });

  it("a toggle and a pulled merge running together both land", async () => {
    const api = createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);
    await api.store.getState().load();
    await Promise.all([
      api.applyRemote(["r"], "2026-07-04T00:00:00.000Z"),
      api.store.getState().toggle("t"),
    ]);
    const stored = await readJSON<string[]>(STORAGE_KEY, []);
    expect([...stored].sort()).toEqual(["r", "t"]);
    expect([...api.store.getState().order].sort()).toEqual(["r", "t"]);
  });
});

describe("createFavoritesStore extras", () => {
  function setup() {
    return createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);
  }

  it("setOrder replaces the order and stamps updatedAt", async () => {
    const api = setup();
    await api.store.getState().setOrder(["c", "a"]);
    expect(await api.readBlob()).toEqual({ order: ["c", "a"], updatedAt: expect.any(String) });
  });

  it("applyRemote de-duplicates the local list", async () => {
    const api = setup();
    await writeJSON(STORAGE_KEY, ["a", "a", "b"]);
    await api.applyRemote(["b", "c"]);
    expect(await readJSON<string[]>(STORAGE_KEY, [])).toEqual(["a", "b", "c"]);
  });

  it("applyRemote without any watermark leaves updatedAt unset", async () => {
    const api = setup();
    await api.applyRemote(["a"]);
    expect(await readJSON(UPDATED_AT_KEY, null)).toBeNull();
  });

  it("applyRemote keeps the local watermark when the remote has none", async () => {
    const api = setup();
    await writeJSON(UPDATED_AT_KEY, "2026-01-01T00:00:00.000Z");
    await api.applyRemote(["a"]);
    expect(await readJSON(UPDATED_AT_KEY, null)).toBe("2026-01-01T00:00:00.000Z");
  });

  it("applyRemote updates a loaded store in memory", async () => {
    const api = setup();
    await api.store.getState().load();
    await api.applyRemote(["r"], "2026-07-04T00:00:00.000Z");
    expect(api.store.getState()).toMatchObject({
      order: ["r"],
      updatedAt: "2026-07-04T00:00:00.000Z",
    });
  });

  it("applyRemote leaves an unloaded store untouched", async () => {
    const api = setup();
    await api.applyRemote(["r"], "2026-07-04T00:00:00.000Z");
    expect(api.store.getState().order).toEqual([]);
  });

  it("actions route to the store", async () => {
    const api = setup();
    await api.actions.load();
    await api.actions.toggle("a");
    await api.actions.setOrder(["b"]);
    expect(api.store.getState().order).toEqual(["b"]);
  });

  it("hooks expose order and membership after loading once", async () => {
    const api = setup();
    await writeJSON(STORAGE_KEY, ["a"]);
    const { result } = await renderHook(() => {
      useEnsureFavoritesLoaded(api);
      return { order: useFavoritesOrder(api), hasA: useIsInFavorites(api, "a") };
    });
    await waitFor(() => expect(result.current.order).toEqual(["a"]));
    expect(result.current.hasA).toBe(true);
  });

  it("useEnsureFavoritesLoaded skips a ready store", async () => {
    const api = setup();
    api.store.setState({ isReady: true });
    await writeJSON(STORAGE_KEY, ["a"]);
    await renderHook(() => useEnsureFavoritesLoaded(api));
    expect(api.store.getState().order).toEqual([]);
  });
});

describe("favorites removal markers (tombstones)", () => {
  const ITEMS_KEY = "@test/fav_items";

  function tracked() {
    return createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY, ITEMS_KEY);
  }

  it("records an add time per id and a removal marker when an id is dropped", async () => {
    const api = tracked();
    await api.actions.toggle("a");
    await api.actions.toggle("b");
    await api.actions.toggle("a");

    const blob = await api.readBlob();
    expect(blob.order).toEqual(["b"]);
    expect(Object.keys(blob.added ?? {})).toEqual(["b"]);
    expect(Object.keys(blob.removed ?? {})).toEqual(["a"]);

    // Saving it again clears the marker.
    await api.actions.restore("a", 0);
    const after = await api.readBlob();
    expect(after.order).toEqual(["a", "b"]);
    expect(after.removed).toBeUndefined();
  });

  it("setOrder marks the ids it leaves out as removed", async () => {
    const api = tracked();
    await api.actions.setOrder(["a", "b", "c"]);
    await api.actions.setOrder(["c", "a"]);
    expect(Object.keys((await api.readBlob()).removed ?? {})).toEqual(["b"]);
  });

  it("an id removed here does not come back from an older remote list", async () => {
    const api = tracked();
    await api.actions.setOrder(["a", "b"]);
    await api.actions.toggle("a");

    // A device (or an older build) that still has "a" and no tombstones.
    await api.applyRemote(["a", "b"], "2999-01-01T00:00:00.000Z");

    expect(api.store.getState().order).toEqual(["b"]);
    const blob = await api.readBlob();
    expect(Object.keys(blob.removed ?? {})).toEqual(["a"]);
    // The server still shows "a": stamped now so the removal is pushed again.
    expect((blob.updatedAt ?? "") < "2999-01-01T00:00:00.000Z").toBe(true);
  });

  it("drops an id another device removed after it was added here", async () => {
    const api = tracked();
    await api.actions.setOrder(["a", "b"]);
    const addedHere = (await api.readBlob()).added?.a ?? "";

    const removedLater = new Date(Date.parse(addedHere) + 1000).toISOString();
    await api.applyRemote(["b"], "2999-01-01T00:00:00.000Z", { removed: { a: removedLater } });

    expect(api.store.getState().order).toEqual(["b"]);
    // Same set as the server copy: the remote watermark is taken, no re-stamp.
    expect((await api.readBlob()).updatedAt).toBe("2999-01-01T00:00:00.000Z");
  });

  it("keeps an id re-added on another device after this device removed it", async () => {
    const api = tracked();
    await api.actions.setOrder(["a", "b"]);
    await api.actions.toggle("a");
    const removedHere = (await api.readBlob()).removed?.a ?? "";
    const readdedLater = new Date(Date.parse(removedHere) + 1000).toISOString();

    await api.applyRemote(["b", "a"], "2999-01-01T00:00:00.000Z", {
      added: { a: readdedLater },
    });

    expect(api.store.getState().order).toEqual(["b", "a"]);
    expect((await api.readBlob()).removed).toBeUndefined();
  });

  it("device-local lists (no items key) keep no markers and ignore pulled ones", async () => {
    const api = createFavoritesStore(STORAGE_KEY, UPDATED_AT_KEY);
    await api.actions.setOrder(["a"]);
    await api.applyRemote(["a"], undefined, { removed: { a: "2999-01-01T00:00:00.000Z" } });
    expect(api.store.getState().order).toEqual(["a"]);
    expect(await readJSON(ITEMS_KEY, null)).toBeNull();
  });
});

describe("mergeFavoriteLists", () => {
  const NOW = Date.parse("2026-07-10T00:00:00.000Z");

  it("unions both sides, local order first", () => {
    expect(mergeFavoriteLists({ order: ["a", "b"] }, { order: ["c", "a"] }, NOW)).toEqual({
      order: ["a", "b", "c"],
      added: {},
      removed: {},
      differsFromRemote: true,
    });
  });

  it("removes ids whose tombstone is newer than their add (either side), ties remove", () => {
    const merged = mergeFavoriteLists(
      {
        order: ["a", "b"],
        added: { a: "2026-07-01T00:00:00.000Z", b: "2026-07-05T00:00:00.000Z" },
      },
      {
        order: ["c"],
        added: { c: "2026-07-01T00:00:00.000Z" },
        removed: {
          a: "2026-07-02T00:00:00.000Z",
          b: "2026-07-04T00:00:00.000Z",
          c: "2026-07-01T00:00:00.000Z",
        },
      },
      NOW,
    );
    expect(merged.order).toEqual(["b"]);
    expect(merged.removed).toEqual({
      a: "2026-07-02T00:00:00.000Z",
      c: "2026-07-01T00:00:00.000Z",
    });
    expect(merged.added).toEqual({ b: "2026-07-05T00:00:00.000Z" });
  });

  it("removes ids saved before add times existed when any tombstone names them", () => {
    const merged = mergeFavoriteLists(
      { order: ["legacy"] },
      { order: [], removed: { legacy: "2020-01-01T00:00:00.000Z" } },
      Date.parse("2020-02-01T00:00:00.000Z"),
    );
    expect(merged.order).toEqual([]);
    expect(merged.differsFromRemote).toBe(false);
  });

  it("prunes tombstones older than the TTL", () => {
    const merged = mergeFavoriteLists(
      {
        order: [],
        removed: { old: "2025-01-01T00:00:00.000Z", fresh: "2026-07-01T00:00:00.000Z" },
      },
      { order: [] },
      NOW,
    );
    expect(merged.removed).toEqual({ fresh: "2026-07-01T00:00:00.000Z" });
  });

  it("does not differ from the remote when only the order differs", () => {
    expect(
      mergeFavoriteLists({ order: ["b", "a"] }, { order: ["a", "b"] }, NOW).differsFromRemote,
    ).toBe(false);
  });
});
