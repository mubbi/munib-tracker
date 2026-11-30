import { renderHook } from "@testing-library/react-native";
import {
  isArabicRootLikeQuery,
  useQuranRootsSearchGroup,
} from "@/components/quran/roots/use-roots-search-group";
import { buckwalterToArabic, rootToArabic } from "@/lib/quran-morphology/buckwalter";
import type { RootIndex } from "@/lib/quran-morphology/build-index";
import { lemmaCount, rootCount } from "@/lib/quran-roots";
import { quranRootsStore } from "@/stores/quran-roots-store";
import { buildFixtureIndex, seedRootIndex } from "@/test-support/quran-morphology";

const ensure = jest.fn(async () => {});
let index: RootIndex;

beforeAll(async () => {
  index = await buildFixtureIndex();
});

beforeEach(() => {
  ensure.mockClear();
  seedRootIndex(index);
  quranRootsStore.setState({ ensure });
});

async function setup(query: string) {
  const { result } = await renderHook(() => useQuranRootsSearchGroup(query));
  return result.current;
}

describe("isArabicRootLikeQuery", () => {
  it.each([
    [rootToArabic("rHm"), true],
    ["rHm", false],
    ["", false],
  ])("%s → %s", (query, expected) => {
    expect(isArabicRootLikeQuery(query)).toBe(expected);
  });
});

describe("useQuranRootsSearchGroup", () => {
  it("returns a Root group for Arabic root letters in the index", async () => {
    const group = await setup(rootToArabic("rHm"));
    expect(ensure).toHaveBeenCalled();
    expect(group).toEqual({
      category: "roots",
      total: 1,
      results: [
        {
          key: "roots:rHm",
          category: "roots",
          title: rootToArabic("rHm"),
          arabic: rootToArabic("rHm"),
          subtitle: `Lemmas: ${lemmaCount(index, "rHm")}`,
          badge: `Occurrences: ${rootCount(index, "rHm")}`,
          href: "/quran/roots/[root]",
          params: { root: "rHm" },
        },
      ],
    });
  });

  it("skips Latin input without loading the index", async () => {
    expect(await setup("rHm")).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
  });

  it("returns null while the index isn't on the device", async () => {
    seedRootIndex(null);
    quranRootsStore.setState({ ensure });
    expect(await setup(rootToArabic("rHm"))).toBeNull();
  });

  it("returns null when the letters aren't a root in the index", async () => {
    expect(await setup(rootToArabic("zzq"))).toBeNull();
  });

  it("returns null for a rootless whole word", async () => {
    expect(await setup(buckwalterToArabic("humu"))).toBeNull();
  });
});
