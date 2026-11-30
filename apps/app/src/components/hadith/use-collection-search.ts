import type { HadithItem } from "@munib-tracker/shared/types";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { runWhenIdle } from "@/lib/run-when-idle";
import { createHadithSearch, type FuzzyIndex } from "@/lib/search";

/** Same pause as universal search before a keystroke runs the in-collection search. */
export const HADITH_SEARCH_DEBOUNCE_MS = 180;
/** Search hits fetched per page; "Load more" adds another page (Bukhari ≈ 7.5k items). */
export const HADITH_SEARCH_PAGE_SIZE = 200;

const NO_HITS: HadithItem[] = [];

/**
 * The in-collection search bar of a hadith collection (MOB-Q-15).
 *
 * - The field (`query`) follows every keystroke; the search runs on the
 *   debounced value, so typing never waits on a scan. Clearing the field ends
 *   the search at once.
 * - Hits are fetched a page at a time (`loadMore` adds a page); `total` still
 *   counts every hit — counted only when a page is full, i.e. when there may be
 *   more.
 * - The fuzzy index is O(n) over every item, so it is built off the render
 *   path: when idle once the items land, or as soon as a search starts if the
 *   idle build has not run yet. It is keyed to the item list and translation,
 *   never rebuilt per keystroke.
 */
export function useHadithCollectionSearch({
  items,
  translationLocale,
  initialQuery = "",
}: {
  items: HadithItem[];
  translationLocale: string;
  /** Seeds the field, e.g. `?q=` from universal search or an evidence link. */
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const debouncedQuery = useDebouncedValue(query, HADITH_SEARCH_DEBOUNCE_MS);
  const searchQuery = query.trim() ? debouncedQuery.trim() : "";
  const searching = searchQuery.length > 0;

  // How many hits to fetch — keyed to the query, so a new query starts again
  // from one page without an extra reset render.
  const [page, setPage] = useState({ query: "", limit: HADITH_SEARCH_PAGE_SIZE });
  const limit = page.query === searchQuery ? page.limit : HADITH_SEARCH_PAGE_SIZE;

  const [built, setBuilt] = useState<{
    items: HadithItem[];
    locale: string;
    index: FuzzyIndex<HadithItem>;
  } | null>(null);
  const index = built?.items === items && built.locale === translationLocale ? built.index : null;
  useEffect(() => {
    // Already have an index for exactly this item list + translation — nothing to do.
    if (built?.items === items && built.locale === translationLocale) return;
    if (items.length === 0) {
      if (built) setBuilt(null);
      return;
    }
    const build = () =>
      setBuilt({ items, locale: translationLocale, index: createHadithSearch(items) });
    // Searching now (after the debounce, so not on a keystroke): build at once so
    // results aren't stalled behind idle work (also covers a `q`-seeded arrival).
    if (searching) {
      build();
      return;
    }
    // Idle: defer the build so it doesn't compete with mount/nav animations.
    const handle = runWhenIdle(build);
    return () => handle.cancel();
  }, [items, searching, built, translationLocale]);

  const result = useMemo(() => {
    // `index` is null only for the single frame between a search starting and
    // the synchronous build effect landing — treat that as "no results yet".
    if (!searching || !index) return { hits: NO_HITS, total: 0 };
    const hits = index.search(searchQuery, limit);
    const total = hits.length < limit ? hits.length : index.count(searchQuery);
    return { hits, total: Math.max(total, hits.length) };
  }, [index, searchQuery, limit, searching]);

  const loadMore = useCallback(
    () => setPage({ query: searchQuery, limit: limit + HADITH_SEARCH_PAGE_SIZE }),
    [searchQuery, limit],
  );

  return {
    /** The field's text (every keystroke). */
    query,
    setQuery,
    /** The trimmed, debounced query the hits are for; empty when not searching. */
    searchQuery,
    searching,
    hits: result.hits,
    total: result.total,
    hasMore: searching && result.hits.length < result.total,
    loadMore,
  };
}
