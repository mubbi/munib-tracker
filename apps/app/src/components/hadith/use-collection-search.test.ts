import { act, renderHook } from "@testing-library/react-native";

import {
  HADITH_SEARCH_DEBOUNCE_MS,
  HADITH_SEARCH_PAGE_SIZE,
  useHadithCollectionSearch,
} from "@/components/hadith/use-collection-search";
import { buildHadithItem } from "@/test-support/fixtures/hadith";

/** 450 "prayer" hadith (more than two pages) and one about fasting. */
const ITEMS = [
  ...Array.from({ length: 450 }, (_, i) =>
    buildHadithItem({ id: `h:${i}`, number: String(i + 1000), english: "On prayer" }),
  ),
  buildHadithItem({ id: "fast", number: "9000", english: "On fasting" }),
];

async function setup(initialQuery = "") {
  return renderHook(() =>
    useHadithCollectionSearch({ items: ITEMS, translationLocale: "en", initialQuery }),
  );
}

describe("useHadithCollectionSearch", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("searches only once typing pauses", async () => {
    const { result } = await setup();
    await act(async () => result.current.setQuery("fasting"));
    expect(result.current.query).toBe("fasting");
    expect(result.current.searching).toBe(false);
    expect(result.current.hits).toEqual([]);

    await act(async () => {
      jest.advanceTimersByTime(HADITH_SEARCH_DEBOUNCE_MS);
    });
    expect(result.current.searching).toBe(true);
    expect(result.current.hits.map((h) => h.id)).toEqual(["fast"]);
    expect(result.current.total).toBe(1);
    expect(result.current.hasMore).toBe(false);
  });

  it("searches a seeded query at once and ends the search as soon as the field clears", async () => {
    const { result } = await setup("fasting");
    expect(result.current.searchQuery).toBe("fasting");
    expect(result.current.hits).toHaveLength(1);

    await act(async () => result.current.setQuery(""));
    expect(result.current.searching).toBe(false);
    expect(result.current.hits).toEqual([]);
  });

  it("fetches a page of hits, counts them all and loads more on demand", async () => {
    const { result } = await setup("prayer");
    expect(result.current.hits).toHaveLength(HADITH_SEARCH_PAGE_SIZE);
    expect(result.current.total).toBe(450);
    expect(result.current.hasMore).toBe(true);

    await act(async () => result.current.loadMore());
    expect(result.current.hits).toHaveLength(HADITH_SEARCH_PAGE_SIZE * 2);
    await act(async () => result.current.loadMore());
    expect(result.current.hits).toHaveLength(450);
    expect(result.current.hasMore).toBe(false);
  });

  it("starts a new query from one page", async () => {
    const { result } = await setup("prayer");
    await act(async () => result.current.loadMore());
    await act(async () => result.current.setQuery("on prayer"));
    await act(async () => {
      jest.advanceTimersByTime(HADITH_SEARCH_DEBOUNCE_MS);
    });
    expect(result.current.searchQuery).toBe("on prayer");
    expect(result.current.hits).toHaveLength(HADITH_SEARCH_PAGE_SIZE);
  });
});
