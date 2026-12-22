import { describe, expect, it, jest } from "@jest/globals";

import {
  createFuzzyIndex,
  fusePattern,
  fuseSearch,
  MIN_TOKEN_LENGTH,
  makeFuse,
  normalize,
  tokenize,
} from "./search-fuse";
import type { SearchResult } from "./search-types";

describe("normalize / tokenize", () => {
  it("folds diacritics and joiners", () => {
    expect(normalize("Subhân-Allâh!")).toBe("subhanallah");
  });

  it("matches Urdu/Persian keyboard letters to the Arabic text", () => {
    expect(normalize("رحیم")).toBe(normalize("رَحِيمٌ")); // Farsi yeh U+06CC
    expect(normalize("کتاب")).toBe(normalize("كِتَابٌ")); // keheh U+06A9
    expect(normalize("رحمہ")).toBe(normalize("رحمة")); // heh goal U+06C1
    // Do-chashmi heh is its own Urdu letter (بھ ≠ بہ), so it stays distinct.
    expect(normalize("بھ")).not.toBe(normalize("بہ"));
  });

  it("returns no tokens for short queries", () => {
    expect(tokenize("a")).toEqual([]);
    expect(tokenize("  ")).toEqual([]);
  });

  it("splits normalized tokens", () => {
    expect(tokenize("Al Baqarah")).toEqual(["al", "baqarah"]);
  });
});

describe("fusePattern", () => {
  it("joins tokens with spaces for extended search", () => {
    expect(fusePattern("Al Baqarah")).toBe("al baqarah");
  });

  it("drops tokens below MIN_TOKEN_LENGTH", () => {
    expect(fusePattern("a ba")).toBe("ba");
    expect(MIN_TOKEN_LENGTH).toBe(2);
  });
});

describe("makeFuse defaults", () => {
  type Item = { title: string; body?: string };

  const items: Item[] = [
    { title: "Al-Fatihah", body: "Opening chapter" },
    { title: "Al-Baqarah", body: "The cow" },
    { title: "Al-Imran", body: "Family of Imran" },
  ];

  const fields = [
    { key: "title", weight: 2, get: (item: Item) => item.title },
    { key: "body", weight: 1, get: (item: Item) => item.body },
  ];

  it("finds fuzzy matches with typo tolerance", () => {
    const fuse = makeFuse(items, fields);
    const matches = fuse.search(fusePattern("fatiah"));
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]?.item.item.title).toBe("Al-Fatihah");
  });

  it("ranks title matches above body-only matches", () => {
    const fuse = makeFuse(items, fields);
    const matches = fuse.search(fusePattern("baqarah"));
    expect(matches[0]?.item.item.title).toBe("Al-Baqarah");
  });
});

describe("fuseSearch", () => {
  type Row = { name: string; note?: string | null };
  const rows: Row[] = [
    { name: "Ayat al-Kursi", note: null },
    { name: "Ayat an-Nur" },
    { name: "Surah al-Mulk", note: "ayat of protection" },
  ];
  const fuse = makeFuse(rows, [
    { key: "name", weight: 2, get: (row) => row.name },
    { key: "note", weight: 1, get: (row) => row.note },
  ]);
  const toResult = (row: Row): SearchResult => ({
    key: row.name,
    category: "dua",
    title: row.name,
    href: "/dua/detail/[id]",
    params: { id: row.name },
  });

  it("maps the first `limit` matches and counts them all", () => {
    const { results, total } = fuseSearch(fuse, "ayat", 2, toResult);
    expect(total).toBe(3);
    expect(results.map((result) => result.title)).toHaveLength(2);
  });

  it("indexes a missing field as empty text", () => {
    expect(fuseSearch(fuse, "protection", 5, toResult).results.map((r) => r.title)).toEqual([
      "Surah al-Mulk",
    ]);
  });

  it("returns nothing for a query too short to search", () => {
    const map = jest.fn(toResult);
    expect(fuseSearch(fuse, "a", 5, map)).toEqual({ results: [], total: 0 });
    expect(map).not.toHaveBeenCalled();
  });
});

describe("createFuzzyIndex", () => {
  it("returns empty results for too-short queries", () => {
    const index = createFuzzyIndex(
      [{ name: "Fajr" }],
      [{ key: "name", weight: 1, get: (row) => row.name }],
    );
    expect(index.search("f")).toEqual([]);
    expect(index.count("f")).toBe(0);
  });

  it("respects limit and count", () => {
    const rows = [{ name: "Fajr" }, { name: "Dhuhr" }, { name: "Asr" }];
    const index = createFuzzyIndex(rows, [{ key: "name", weight: 1, get: (row) => row.name }]);
    expect(index.search("ajr", 1)).toHaveLength(1);
    expect(index.count("ajr")).toBeGreaterThanOrEqual(1);
  });
});

describe("createFuzzyIndex laziness", () => {
  it("reads no fields until the first real query", () => {
    const get = jest.fn((item: { title: string }) => item.title);
    const index = createFuzzyIndex(
      [{ title: "Morning adhkar" }, { title: "Evening adhkar" }],
      [{ key: "title", weight: 1, get }],
    );
    expect(get).not.toHaveBeenCalled();
    expect(index.search("a")).toEqual([]);
    expect(index.count("")).toBe(0);
    expect(get).not.toHaveBeenCalled();

    expect(index.search("morning").map((item) => item.title)).toEqual(["Morning adhkar"]);
    expect(index.count("adhkar")).toBe(2);
    // Built once, then reused.
    expect(get).toHaveBeenCalledTimes(2);
  });
});
