import type { AyahNote } from "@munib-tracker/shared/types";
import { renderHook } from "@testing-library/react-native";

import { useQuranNotesSearchGroup } from "./use-notes-search-group";

const mockEnsureLoaded = jest.fn();
let mockLive: AyahNote[] = [];

jest.mock("@/stores/quran-notes-store", () => ({
  useEnsureQuranNotesLoaded: () => mockEnsureLoaded(),
  useQuranNotesIndex: () => ({ live: mockLive }),
}));

const at = "2026-11-01T00:00:00.000Z";

function note(id: string, overrides: Partial<AyahNote> = {}): AyahNote {
  return {
    id,
    surah: 2,
    ayah: 255,
    body: "",
    tags: [],
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

async function group(query: string) {
  const { result } = await renderHook(() => useQuranNotesSearchGroup(query));
  return result.current;
}

beforeEach(() => {
  mockEnsureLoaded.mockClear();
  mockLive = [];
});

describe("useQuranNotesSearchGroup", () => {
  it("asks the store to load and returns nothing without notes", async () => {
    await expect(group("patience")).resolves.toBeNull();
    expect(mockEnsureLoaded).toHaveBeenCalled();
  });

  it("returns nothing for a blank query", async () => {
    mockLive = [note("a", { body: "patience" })];
    await expect(group("   ")).resolves.toBeNull();
  });

  it("returns nothing when no note matches", async () => {
    mockLive = [note("a", { body: "patience" })];
    await expect(group("zzzzqqq")).resolves.toBeNull();
  });

  it("maps matching notes to universal-search results", async () => {
    mockLive = [
      note("a", { body: "  Patience in hardship  ", surah: 2, ayah: 153 }),
      note("b", { body: "", tags: ["patience", "sabr"], surah: 999, ayah: 1 }),
    ];
    const result = await group("patience");
    expect(result).toMatchObject({ category: "notes", total: 2 });
    const byKey = Object.fromEntries((result?.results ?? []).map((r) => [r.key, r]));
    expect(byKey["notes:a"]).toEqual({
      key: "notes:a",
      category: "notes",
      title: "Patience in hardship",
      subtitle: "Al-Baqarah",
      badge: "2:153",
      href: "/quran/[surah]",
      params: { surah: "2", ayah: "153" },
    });
    // A tags-only note is titled by its tags; an unknown surah has no subtitle.
    expect(byKey["notes:b"]).toMatchObject({
      title: "#patience #sabr",
      subtitle: undefined,
      params: { surah: "999", ayah: "1" },
    });
  });

  it("caps the listed results at 20 but reports the full total", async () => {
    mockLive = Array.from({ length: 25 }, (_, i) =>
      note(`n${i}`, { body: `patience ${i}`, ayah: i + 1 }),
    );
    const result = await group("patience");
    expect(result?.total).toBe(25);
    expect(result?.results).toHaveLength(20);
  });

  it("truncates long note bodies to 140 characters", async () => {
    mockLive = [note("long", { body: `patience ${"x".repeat(300)}` })];
    const result = await group("patience");
    expect(result?.results[0].title).toHaveLength(140);
  });
});
