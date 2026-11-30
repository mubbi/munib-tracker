import {
  asVaultDoc,
  deleteItem,
  getLiveItem,
  mergeVaultDocs,
  putItem,
  type VaultDoc,
  vaultDocsEqual,
} from "./doc-merge";

type Note = { text: string };
const T1 = "2026-11-01T00:00:00.000Z";
const T2 = "2026-11-02T00:00:00.000Z";

const empty = (): VaultDoc<Note> => ({ v: 1, items: {} });

describe("vault doc-merge edge cases", () => {
  it("coerces a valid document as-is and anything else to an empty one", () => {
    const doc = putItem(empty(), "a", { text: "x" }, T1);
    expect(asVaultDoc(doc)).toBe(doc);
    expect(asVaultDoc("nope")).toEqual({ v: 1, items: {} });
  });

  describe("getLiveItem", () => {
    it("returns a live item", () => {
      const doc = putItem(empty(), "a", { text: "x" }, T1);
      expect(getLiveItem(doc, "a")).toMatchObject({ id: "a", text: "x" });
    });

    it("hides a tombstoned item and an unknown id", () => {
      const doc = deleteItem(putItem(empty(), "a", { text: "x" }, T1), "a", T2);
      expect(getLiveItem(doc, "a")).toBeUndefined();
      expect(getLiveItem(doc, "missing")).toBeUndefined();
    });
  });

  it("leaves the document untouched when deleting an unknown item", () => {
    const doc = putItem(empty(), "a", { text: "x" }, T1);
    expect(deleteItem(doc, "missing", T2)).toBe(doc);
  });

  describe("equal timestamps", () => {
    it("keeps a local tombstone over a live remote item", () => {
      const live = putItem(empty(), "a", { text: "x" }, T1);
      const local = { v: 1 as const, items: { a: { id: "a", updatedAt: T1, deletedAt: T1 } } };
      const merged = mergeVaultDocs<Note>(local as VaultDoc<Note>, live);
      expect(merged.items.a?.deletedAt).toBe(T1);
    });

    it("takes a remote tombstone over a live local item", () => {
      const live = putItem(empty(), "a", { text: "x" }, T1);
      const remote = { v: 1 as const, items: { a: { id: "a", updatedAt: T1, deletedAt: T1 } } };
      const merged = mergeVaultDocs<Note>(live, remote as VaultDoc<Note>);
      expect(merged.items.a?.deletedAt).toBe(T1);
    });

    it("picks the lexically larger payload on either side", () => {
      const small = putItem(empty(), "a", { text: "a" }, T1);
      const large = putItem(empty(), "a", { text: "b" }, T1);
      expect(mergeVaultDocs(small, large).items.a?.text).toBe("b");
      expect(mergeVaultDocs(large, small).items.a?.text).toBe("b");
    });
  });

  it("compares documents with undefined and non-JSON values structurally", () => {
    const withFn = { v: 1, items: { a: { id: "a", updatedAt: T1, extra: () => 1 } } };
    const withNull = { v: 1, items: { a: { id: "a", updatedAt: T1, extra: null } } };
    expect(vaultDocsEqual(withFn as never, withNull as never)).toBe(true);
    expect(
      vaultDocsEqual(
        { v: 1, items: { a: { id: "a", updatedAt: T1, list: [1, 2] } } } as never,
        { v: 1, items: { a: { id: "a", updatedAt: T1, list: [2, 1] } } } as never,
      ),
    ).toBe(false);
  });
});
