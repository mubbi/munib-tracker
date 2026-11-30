import { act, renderHook, waitFor } from "@testing-library/react-native";

import type { HadithBookmark } from "@/db/repositories/hadith-repository";
import type { QuranBookmark } from "@/db/repositories/quran-repository";
import { deferred } from "@/test-support/async";

type Named = { id: string; title?: string; reference?: string };

const mockState = {
  quran: [] as QuranBookmark[],
  duaIds: [] as string[],
  zikrIds: [] as string[],
  duroodIds: [] as string[],
  nameIds: [] as string[],
  notes: [] as { id: string; surah: number; ayah: number; body: string; updatedAt: string }[],
  corpora: {
    duas: [] as Named[],
    duroods: [] as Named[],
    names: [] as { id: string; transliteration: string; translation: string }[],
  } as Record<string, unknown[]>,
  zikr: {} as Record<string, { title: string; reference?: string }>,
};
const mockGetBookmarks = jest.fn<Promise<HadithBookmark[]>, []>();
const mockEnsureZikr = jest.fn<Promise<void>, []>();

jest.mock("@/db", () => ({
  ...jest.requireActual("@/db"),
  HadithRepository: { getBookmarks: () => mockGetBookmarks() },
}));
jest.mock("@/hooks/use-content-corpus", () => ({
  useContentCorpus: (corpus: string) => ({ items: mockState.corpora[corpus] }),
}));
jest.mock("@/lib/content-loaders", () => ({
  DUA_CORPUS: "duas",
  DUROOD_CORPUS: "duroods",
  NAMES_CORPUS: "names",
}));
jest.mock("@/lib/hadith", () => ({
  getBundledCollection: (id: string) =>
    id === "nawawi40" ? { collection: { nameEnglish: "Forty Hadith" } } : undefined,
  getBundledCollectionData: (id: string) =>
    id === "nawawi40" ? { items: [{ id: "nawawi40:1", reference: "Hadith 1" }] } : undefined,
}));
jest.mock("@/lib/zikr", () => ({
  ensureZikrCorpus: () => mockEnsureZikr(),
  getZikrById: (id: string) => mockState.zikr[id],
}));
jest.mock("@/stores/dua-favorites-store", () => ({
  useEnsureDuaFavoritesLoaded: () => undefined,
  useFavoriteDuaIds: () => mockState.duaIds,
}));
jest.mock("@/stores/durood-favorites-store", () => ({
  useEnsureDuroodFavoritesLoaded: () => undefined,
  useFavoriteDuroodIds: () => mockState.duroodIds,
}));
jest.mock("@/stores/name-favorites-store", () => ({
  useEnsureNameFavoritesLoaded: () => undefined,
  useFavoriteNameIds: () => mockState.nameIds,
}));
jest.mock("@/stores/preferences-store", () => ({
  ...jest.requireActual("@/stores/preferences-store"),
  useFavoriteZikrIds: () => mockState.zikrIds,
}));
jest.mock("@/stores/quran-notes-store", () => ({
  useEnsureQuranNotesLoaded: () => undefined,
  useQuranNotesIndex: () => ({ live: mockState.notes }),
}));
jest.mock("@/stores/quran-store", () => ({
  useQuranBookmarks: () => mockState.quran,
}));

import { SAVED_FILTERS, savedFilterOf, useSavedItems } from "./use-saved-items";

function hadithBookmark(overrides: Partial<HadithBookmark>): HadithBookmark {
  return {
    id: "h-1",
    hadithId: "nawawi40:1",
    collection: "nawawi40",
    number: "1",
    createdAt: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

async function setup() {
  const hook = await renderHook(() => useSavedItems());
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  return hook;
}

beforeEach(() => {
  mockState.quran = [];
  mockState.duaIds = [];
  mockState.zikrIds = [];
  mockState.duroodIds = [];
  mockState.nameIds = [];
  mockState.notes = [];
  mockState.corpora = { duas: [], duroods: [], names: [] };
  mockState.zikr = {};
  mockGetBookmarks.mockReset();
  mockGetBookmarks.mockResolvedValue([]);
  mockEnsureZikr.mockReset();
  mockEnsureZikr.mockResolvedValue(undefined);
});

describe("savedFilterOf", () => {
  it("folds adhkar and duroods into the Duas chip", () => {
    expect(savedFilterOf("zikr")).toBe("duas");
    expect(savedFilterOf("duroods")).toBe("duas");
    expect(savedFilterOf("quran")).toBe("quran");
    expect(savedFilterOf("notes")).toBe("notes");
    expect(SAVED_FILTERS[0]).toBe("all");
  });
});

describe("useSavedItems", () => {
  it("is empty and loaded when nothing is saved", async () => {
    const { result } = await setup();
    expect(result.current.items).toEqual([]);
  });

  it("titles Qur'an bookmarks by surah name, or by number when unknown", async () => {
    mockState.quran = [
      { id: "q-1", surah: 18, ayah: 10, createdAt: "2026-11-20T10:00:00.000Z" },
      { id: "q-2", surah: 999, ayah: 1, createdAt: "2026-11-21T10:00:00.000Z" },
    ];
    const { result } = await setup();
    expect(result.current.items.map((i) => i.title)).toEqual(["999 999:1", "Al-Kahf 18:10"]);
    expect(result.current.items[1]).toMatchObject({
      key: "quran:q-1",
      kind: "quran",
      href: { pathname: "/quran/[surah]", params: { surah: "18", ayah: "10" } },
    });
  });

  it("names hadith bookmarks from the bundled, remote or raw collection id", async () => {
    mockGetBookmarks.mockResolvedValue([
      hadithBookmark({ id: "h-1", createdAt: "2026-11-23T10:00:00.000Z" }),
      hadithBookmark({
        id: "h-2",
        hadithId: "nawawi40:2",
        number: "2",
        createdAt: "2026-11-22T10:00:00.000Z",
      }),
      hadithBookmark({
        id: "h-3",
        collection: "bukhari",
        hadithId: "bukhari:7",
        number: "7",
        createdAt: "2026-11-21T10:00:00.000Z",
      }),
      hadithBookmark({
        id: "h-4",
        collection: "mystery",
        hadithId: "mystery:3",
        number: "3",
        createdAt: "2026-11-20T10:00:00.000Z",
      }),
    ]);
    const { result } = await setup();
    expect(result.current.items.map((i) => [i.title, i.href])).toEqual([
      [
        "Forty Hadith #1",
        { pathname: "/hadith/[collection]", params: { collection: "nawawi40", q: "Hadith 1" } },
      ],
      ["Forty Hadith #2", { pathname: "/hadith/[collection]", params: { collection: "nawawi40" } }],
      [
        "Sahih al-Bukhari #7",
        { pathname: "/hadith/[collection]", params: { collection: "bukhari" } },
      ],
      ["mystery #3", { pathname: "/hadith/[collection]", params: { collection: "mystery" } }],
    ]);
  });

  it("lists favourite duas, adhkar, duroods and names, skipping ids no longer in the corpus", async () => {
    mockState.duaIds = ["d-1", "d-gone"];
    mockState.corpora.duas = [{ id: "d-1", title: "Before sleep", reference: "Bukhari 6324" }];
    mockState.zikrIds = ["z-1", "z-gone"];
    mockState.zikr = { "z-1": { title: "Subhan Allah", reference: "Muslim 2691" } };
    mockState.duroodIds = ["dr-1", "dr-gone"];
    mockState.corpora.duroods = [{ id: "dr-1", title: "Durood Ibrahim" }];
    mockState.nameIds = ["n-1", "n-gone"];
    mockState.corpora.names = [
      { id: "n-1", transliteration: "Ar-Rahman", translation: "The Merciful" },
    ];

    const { result } = await setup();
    await waitFor(() => expect(result.current.items).toHaveLength(4));
    expect(
      result.current.items.map(({ key, kind, title, subtitle, href }) => ({
        key,
        kind,
        title,
        subtitle,
        href,
      })),
    ).toEqual([
      {
        key: "duas:d-1",
        kind: "duas",
        title: "Before sleep",
        subtitle: "Bukhari 6324",
        href: { pathname: "/dua/detail/[id]", params: { id: "d-1" } },
      },
      {
        key: "zikr:z-1",
        kind: "zikr",
        title: "Subhan Allah",
        subtitle: "Muslim 2691",
        href: { pathname: "/zikr/detail/[id]", params: { id: "z-1" } },
      },
      {
        key: "duroods:dr-1",
        kind: "duroods",
        title: "Durood Ibrahim",
        subtitle: undefined,
        href: "/duroods/favorites",
      },
      {
        key: "names:n-1",
        kind: "names",
        title: "Ar-Rahman",
        subtitle: "The Merciful",
        href: { pathname: "/names-of-allah", params: { name: "n-1" } },
      },
    ]);
  });

  it("still lists saved adhkar when the zikr corpus fails to warm", async () => {
    mockEnsureZikr.mockRejectedValue(new Error("chunk failed"));
    mockState.zikrIds = ["z-1"];
    mockState.zikr = { "z-1": { title: "Subhan Allah" } };
    const { result } = await setup();
    await waitFor(() => expect(result.current.items.map((i) => i.key)).toEqual(["zikr:z-1"]));
  });

  it("shows notes with a trimmed preview, or none for a highlight-only note", async () => {
    mockState.notes = [
      {
        id: "note-1",
        surah: 2,
        ayah: 255,
        body: "  Ayat al-Kursi  ",
        updatedAt: "2026-11-24T10:00:00.000Z",
      },
      { id: "note-2", surah: 1, ayah: 1, body: "   ", updatedAt: "2026-11-23T10:00:00.000Z" },
    ];
    const { result } = await setup();
    expect(result.current.items.map((i) => [i.title, i.subtitle])).toEqual([
      ["2:255", "Ayat al-Kursi"],
      ["1:1", undefined],
    ]);
    expect(result.current.items[0]?.href).toEqual({
      pathname: "/quran/[surah]",
      params: { surah: "2", ayah: "255" },
    });
  });

  it("sorts dated items newest first, then undated ones in store order", async () => {
    mockState.quran = [
      { id: "q-old", surah: 1, ayah: 1, createdAt: "2026-11-01T10:00:00.000Z" },
      { id: "q-bad", surah: 1, ayah: 2, createdAt: "not a date" },
      { id: "q-new", surah: 1, ayah: 3, createdAt: "2026-11-25T10:00:00.000Z" },
      { id: "q-empty", surah: 1, ayah: 4, createdAt: "" },
    ];
    mockState.duaIds = ["d-1", "d-2"];
    mockState.corpora.duas = [
      { id: "d-1", title: "One" },
      { id: "d-2", title: "Two" },
    ];
    const { result } = await setup();
    expect(result.current.items.map((i) => i.key)).toEqual([
      "quran:q-new",
      "quran:q-old",
      "quran:q-bad",
      "quran:q-empty",
      "duas:d-1",
      "duas:d-2",
    ]);
    expect(result.current.items[2]?.at).toBeUndefined();
  });

  it("ignores loads that finish after unmount", async () => {
    const bookmarks = deferred<HadithBookmark[]>();
    const zikr = deferred<void>();
    mockGetBookmarks.mockReturnValue(bookmarks.promise);
    mockEnsureZikr.mockReturnValue(zikr.promise);
    const { result, unmount } = await renderHook(() => useSavedItems());
    expect(result.current.loaded).toBe(false);
    await unmount();
    await act(async () => {
      bookmarks.resolve([hadithBookmark({})]);
      zikr.resolve();
      await Promise.resolve();
    });
    expect(result.current.loaded).toBe(false);
    expect(result.current.items).toEqual([]);
  });

  it("ignores a failed zikr warm-up after unmount", async () => {
    const zikr = deferred<void>();
    mockEnsureZikr.mockReturnValue(zikr.promise);
    const { result, unmount } = await renderHook(() => useSavedItems());
    await unmount();
    await act(async () => {
      zikr.reject(new Error("late"));
      await Promise.resolve();
    });
    expect(result.current.items).toEqual([]);
  });
});
