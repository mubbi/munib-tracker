import { useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Platform,
  StyleSheet,
  type TextInputInstance,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { useQuranRootsSearchGroup } from "@/components/quran/roots/use-roots-search-group";
import { SearchIdleState, type SearchSuggestion } from "@/components/search/search-idle-state";
import { type CategoryVisual, SearchResultRow } from "@/components/search/search-result-row";
import { Seo } from "@/components/seo/seo";
import { useSettingsSearch } from "@/components/settings/settings-search-results";
import { VoiceInputButton } from "@/components/stt/voice-input-button";
import { ThemedText } from "@/components/themed-text";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { IconWell } from "@/components/ui/icon-well";
import { NavRow } from "@/components/ui/nav-row";
import { PressableScale } from "@/components/ui/pressable-scale";
import { ResponsiveGrid } from "@/components/ui/responsive-grid";
import { SearchField } from "@/components/ui/search-field";
import { SkeletonPlaceholder } from "@/components/ui/skeleton";
import { TvFocusGuide } from "@/components/ui/tv-focus-guide";
import { TvScrollView } from "@/components/ui/tv-scroll-view";
import { Breakpoints, Radius, Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useAppSafeAreaInsets } from "@/hooks/use-app-safe-area-insets";
import { useHorizontalWheelScroll } from "@/hooks/use-horizontal-wheel-scroll";
import { useSpeechToText } from "@/hooks/use-speech-to-text";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useTvVoiceSearch } from "@/hooks/use-tv-voice-search";
import {
  createLibraryMenuSearch,
  type LibrarySearchEntry,
  libraryMenuForDevice,
  useDestinationScope,
} from "@/lib/library-menu";
import { NAMES_OF_ALLAH_ICON } from "@/lib/names-of-allah-ui";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { useQuranNotesSearchGroup } from "@/lib/quran-notes/use-notes-search-group";
import { isReciteToFindAvailable } from "@/lib/recite-to-find/availability";
import { reciteToFindHref } from "@/lib/recite-to-find/links";
import { useChevronBack, useChevronForward } from "@/lib/rtl";
import { runSearchLightWithGuides } from "@/lib/run-search-light-with-guides";
import { runWhenIdle } from "@/lib/run-when-idle";
import {
  ensureAyahFuse,
  preloadSearchCorpora,
  SEARCH_CATEGORY_ORDER,
  type SearchCategory,
  type SearchGroup,
  type SearchResult,
  searchQuranAyahs,
  tokenize,
} from "@/lib/search";
import { clearRecentSearches, loadRecentSearches, pushRecentSearch } from "@/lib/search-history";
import { type SearchNavigationDeps, searchResultTarget } from "@/lib/search-navigation";
import {
  LIBRARY_SEARCH_CATEGORY,
  SEARCH_FILTER_ORDER,
  type SearchFilterCategory,
} from "@/lib/search-types";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { settingsGroupPath } from "@/lib/settings/routes";
import type { SttErrorKind } from "@/lib/stt";
import { ensureZikrCorpus, getZikrById } from "@/lib/zikr";
import { zikrQuranHref } from "@/lib/zikr-quran";
import { useToast } from "@/providers/toast-provider";

const DEBOUNCE_MS = 180;
/** Matches fetched per light group; ample for a filtered view, cheap for tiny corpora. */
const LIGHT_FETCH_LIMIT = 50;
const AYAH_FETCH_LIMIT = 30;
/** Rows shown per group in the combined "All" view before "see all". */
const PREVIEW_LIMIT = 4;

/** Corpus lookups a zikr hit needs to pick its destination (session / reader / detail). */
const NAVIGATION_DEPS: SearchNavigationDeps = { getZikrById, zikrQuranHref };

/**
 * Wide-screen layout (never TV): centred column caps that match `ScreenLayout`,
 * side filter list at ≥1024, multi-column results.
 */
function searchColumnMaxWidth(width: number): number {
  if (width >= Breakpoints.xwide) return 1320;
  if (width >= Breakpoints.wide) return 1120;
  return 880;
}

/** Focusable result/term controls inside the results body (RN-web Pressables). */
const WEB_FOCUSABLE_SELECTOR = '[role="button"], [tabindex="0"]';

/**
 * Seed prompts shown when the field is empty — tap to search. `key` selects the
 * localized chip label (`search.suggestion.*`); `query` is the language-neutral
 * transliteration the offline index matches, so results are consistent in every
 * locale.
 */
const SUGGESTIONS: SearchSuggestion[] = [
  { key: "kursi", query: "Ayat al-Kursi" },
  { key: "forgiveness", query: "Forgiveness" },
  { key: "morning", query: "Morning" },
  { key: "patience", query: "Patience" },
  { key: "rizq", query: "Rizq" },
  { key: "rahman", query: "Rahman" },
  { key: "sleep", query: "Sleep" },
  { key: "istighfar", query: "Istighfar" },
];

/** "all" or one result category — incl. `library` (Library destinations, P5-33). */
type FilterKey = SearchFilterCategory | "all";

export default function SearchScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const insets = useAppSafeAreaInsets();
  const { colors, tokens } = useThemeTokens();
  const toast = useToast();
  const chevronBackIcon = useChevronBack();
  const chevronForwardIcon = useChevronForward();

  // `?q=` seeds the box: Google Assistant GET_THING ("search for … in Munib
  // Tracker") and other deep links open straight onto results.
  const { q: initialQuery } = useLocalSearchParams<{ q?: string }>();
  const seed = typeof initialQuery === "string" ? initialQuery.slice(0, 120) : "";
  const [query, setQuery] = useState(seed);
  const [debounced, setDebounced] = useState(seed);
  const [pending, setPending] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [recent, setRecent] = useState<string[]>([]);
  const [lightGroups, setLightGroups] = useState<SearchGroup[]>([]);
  const [lightSearching, setLightSearching] = useState(false);
  const [ayah, setAyah] = useState<SearchGroup | null>(null);
  const [ayahLoading, setAyahLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterScrollRef = useHorizontalWheelScroll();
  const tv = isTV();
  const { width } = useWindowDimensions();
  // Tablet / desktop (window width): centred column; ≥1024 adds the side filter list.
  const wideColumn = !tv && width >= Breakpoints.tablet;
  const sideFilters = !tv && width >= Breakpoints.wide;
  const columnStyle = wideColumn
    ? {
        width: "100%" as const,
        maxWidth: searchColumnMaxWidth(width),
        alignSelf: "center" as const,
      }
    : null;
  const inputRef = useRef<TextInputInstance>(null);
  const resultsRef = useRef<ViewInstance>(null);

  const handleSttError = useCallback(
    (kind: SttErrorKind) => {
      switch (kind) {
        case "permission":
          toast.warning(t("search.stt.permissionDenied"));
          break;
        case "noSpeech":
          toast.info(t("search.stt.couldNotHear"));
          break;
        case "unavailable":
          toast.warning(t("search.stt.unavailable"));
          break;
        default:
          toast.error(t("search.stt.errorGeneric"));
      }
    },
    [t, toast],
  );

  const stt = useSpeechToText({
    uiLocale: i18n.language ?? "en",
    onTranscript: setQuery,
    onError: handleSttError,
  });

  // Android TV / Google TV: the system speech prompt (remote microphone).
  const tvVoice = useTvVoiceSearch({
    uiLocale: i18n.language ?? "en",
    onResult: setQuery,
    onUnavailable: () => toast.warning(t("search.stt.unavailable")),
  });

  const toggleVoiceSearch = () => {
    if (stt.listening) {
      stt.stop();
      return;
    }
    // Fresh dictate session replaces the query (typical voice-search UX).
    void stt.start("query", "", "other");
  };

  const setQueryFromInput = (value: string) => {
    if (stt.listening) stt.abort();
    setQuery(value);
  };
  // Read by the web keydown listener; refreshed after each commit (never during
  // render, which would make the React Compiler skip this screen).
  const setQueryFromInputRef = useRef(setQueryFromInput);
  useEffect(() => {
    setQueryFromInputRef.current = setQueryFromInput;
  });
  const categoryVisual = useMemo<Record<SearchFilterCategory, CategoryVisual>>(
    () => ({
      library: {
        icon: { ios: "books.vertical.fill", android: "library_books", web: "library_books" },
        tint: colors.accent,
        soft: tokens.accentSoft,
      },
      quran: {
        icon: { ios: "book.fill", android: "menu_book", web: "menu_book" },
        tint: colors.accent,
        soft: tokens.accentSoft,
      },
      hadith: {
        icon: { ios: "text.book.closed.fill", android: "auto_stories", web: "auto_stories" },
        tint: tokens.status.info.color,
        soft: tokens.status.info.soft,
      },
      dua: {
        icon: {
          ios: "hands.and.sparkles.fill",
          android: "volunteer_activism",
          web: "volunteer_activism",
        },
        tint: tokens.status.success.color,
        soft: tokens.status.success.soft,
      },
      zikr: {
        icon: { ios: "heart.fill", android: "favorite", web: "favorite" },
        tint: tokens.status.danger.color,
        soft: tokens.status.danger.soft,
      },
      name: {
        icon: NAMES_OF_ALLAH_ICON,
        tint: tokens.status.warning.color,
        soft: tokens.status.warning.soft,
      },
      durood: {
        icon: { ios: "heart.text.square.fill", android: "favorite", web: "favorite" },
        tint: colors.accent,
        soft: tokens.accentSoft,
      },
      learn: {
        icon: { ios: "graduationcap.fill", android: "school", web: "school" },
        tint: tokens.status.info.color,
        soft: tokens.status.info.soft,
      },
      settings: {
        icon: { ios: "gearshape.fill", android: "settings", web: "settings" },
        tint: colors.accent,
        soft: tokens.hairline,
      },
      notes: {
        icon: { ios: "note.text", android: "sticky_note_2", web: "sticky_note_2" },
        tint: colors.accent,
        soft: tokens.accentSoft,
      },
      roots: {
        icon: { ios: "character.book.closed.fill", android: "translate", web: "translate" },
        tint: colors.accent,
        soft: tokens.accentSoft,
      },
    }),
    [colors.accent, tokens],
  );

  // Load persisted recent searches once; warm corpora off the critical path.
  useEffect(() => {
    let active = true;
    void loadRecentSearches().then((list) => {
      if (active) setRecent(list);
    });
    void preloadSearchCorpora();
    void ensureZikrCorpus();
    return () => {
      active = false;
    };
  }, []);

  // Debounce the raw query before searching.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === debounced) {
      setPending(false);
      return;
    }
    setPending(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setDebounced(trimmed);
      setPending(false);
    }, DEBOUNCE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query, debounced]);

  const rawHasQuery = tokenize(query.trim()).length > 0;
  const hasQuery = tokenize(debounced).length > 0;

  // Light search over everything except Qur'an ayah full-text — deferred so the
  // loading state can paint before the first (potentially heavy) index build.
  useEffect(() => {
    if (!hasQuery) {
      setLightGroups([]);
      setLightSearching(false);
      return;
    }
    setLightGroups([]);
    setLightSearching(true);
    let cancelled = false;
    const handle = runWhenIdle(() => {
      if (cancelled) return;
      void runSearchLightWithGuides(debounced, LIGHT_FETCH_LIMIT)
        .then((groups) => {
          if (cancelled) return;
          setLightGroups(groups);
          setLightSearching(false);
        })
        .catch(() => {
          if (cancelled) return;
          setLightGroups([]);
          setLightSearching(false);
        });
    });
    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [debounced, hasQuery]);

  // Qur'an ayah full-text is heavy — defer build/scan until idle so the lighter
  // results paint first and typing stays smooth. This runs once per query and is
  // intentionally independent of `filter`: the result is cached in state, so
  // switching tabs only filters the already-fetched data (never re-searches) and
  // the Qur'an chip stays put instead of flickering away.
  useEffect(() => {
    if (!hasQuery) {
      setAyah(null);
      setAyahLoading(false);
      return;
    }
    setAyah(null);
    setAyahLoading(true);
    let cancelled = false;
    const handle = runWhenIdle(() => {
      if (cancelled) return;
      void ensureAyahFuse()
        .then(() => {
          if (cancelled) return;
          const group = searchQuranAyahs(debounced, AYAH_FETCH_LIMIT);
          if (cancelled) return;
          setAyah(group);
          setAyahLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          setAyah(null);
          setAyahLoading(false);
        });
    });
    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [debounced, hasQuery]);

  // Settings rows from the same index as the Settings hub (current locale + English).
  const settingsHits = useSettingsSearch(hasQuery ? debounced : "");
  const settingsGroup = useMemo<SearchGroup | null>(() => {
    if (settingsHits.length === 0) return null;
    return {
      category: "settings",
      total: settingsHits.length,
      results: settingsHits.map((entry) => ({
        key: `settings:${entry.def.id}`,
        category: "settings",
        title: entry.title,
        subtitle: entry.path,
        href: settingsGroupPath(entry.def.group),
        params: { focus: entry.def.id },
      })),
    };
  }, [settingsHits]);

  // NF-3.21 "My notes": the user's own notes, searched on-device only.
  const notesGroup = useQuranNotesSearchGroup(hasQuery ? debounced : "");
  // NF-3.22: Arabic 2–4 letter input that is a root → a "Root" group on top.
  const rootsGroup = useQuranRootsSearchGroup(hasQuery ? debounced : "");

  // Merge ayah matches into the Qur'an group (surah matches first), keeping order.
  const contentGroups = useMemo<SearchGroup[]>(() => {
    if (!ayah || ayah.total === 0) return lightGroups;
    const hasQuran = lightGroups.some((g) => g.category === "quran");
    const merged: SearchGroup[] = hasQuran
      ? lightGroups.map((g) =>
          g.category === "quran"
            ? {
                category: "quran",
                results: [...g.results, ...ayah.results],
                total: g.total + ayah.total,
              }
            : g,
        )
      : [ayah, ...lightGroups];
    return SEARCH_CATEGORY_ORDER.map((c) => merged.find((g) => g.category === c)).filter(
      (g): g is SearchGroup => Boolean(g),
    );
  }, [lightGroups, ayah]);

  const groups = useMemo<SearchGroup[]>(
    () =>
      [rootsGroup, ...contentGroups, notesGroup, settingsGroup].filter((g): g is SearchGroup =>
        Boolean(g),
      ),
    [contentGroups, notesGroup, rootsGroup, settingsGroup],
  );

  // Library destinations (P5-33): the same index + aliases as the Library tab.
  const destinationScope = useDestinationScope();
  const libraryIndex = useMemo(
    () =>
      createLibraryMenuSearch(
        libraryMenuForDevice(destinationScope).map(
          (entry): LibrarySearchEntry => ({ ...entry, label: t(entry.labelKey) }),
        ),
      ),
    [destinationScope, t],
  );
  const libraryHits = useMemo(
    () => (hasQuery ? libraryIndex.search(debounced) : []),
    [debounced, hasQuery, libraryIndex],
  );

  const presentCategories = useMemo<SearchCategory[]>(
    () =>
      SEARCH_CATEGORY_ORDER.filter((c) => {
        const group = groups.find((g) => g.category === c);
        // Hide Qur'an while ayah search is still loading and there are no
        // surah hits yet — avoids a misleading "0" chip (loader still shows).
        if (c === "quran" && ayahLoading && (!group || group.total === 0)) {
          return false;
        }
        return Boolean(group && group.total > 0);
      }),
    [groups, ayahLoading],
  );

  // One chip list in SEARCH_FILTER_ORDER: content categories, then Library.
  const presentFilters = useMemo<SearchFilterCategory[]>(
    () =>
      SEARCH_FILTER_ORDER.filter((c) =>
        c === LIBRARY_SEARCH_CATEGORY ? libraryHits.length > 0 : presentCategories.includes(c),
      ),
    [libraryHits.length, presentCategories],
  );

  const totalCount = useMemo(
    () => groups.reduce((sum, g) => sum + g.total, 0) + libraryHits.length,
    [groups, libraryHits.length],
  );

  const visibleGroups = useMemo(
    () =>
      filter === "all"
        ? groups
        : filter === LIBRARY_SEARCH_CATEGORY
          ? []
          : groups.filter((g) => g.category === filter),
    [groups, filter],
  );

  const remember = useCallback((raw: string) => {
    void pushRecentSearch(raw).then(setRecent);
  }, []);

  // Rows show the results for `debounced`, so a tap is remembered (and the hadith
  // reader primed) with that query — and the callback only changes with the results.
  const openResult = useCallback(
    (result: SearchResult) => {
      remember(debounced || result.title);
      router.push(searchResultTarget(result, debounced, NAVIGATION_DEPS));
    },
    [router, debounced, remember],
  );

  const runSuggestion = (term: string) => {
    setQuery(term);
    setFilter("all");
  };

  const clearRecent = () => {
    void clearRecentSearches();
    setRecent([]);
  };

  /** Web: move keyboard focus to the first result / suggestion in the body. */
  const focusFirstResult = useCallback((): boolean => {
    if (Platform.OS !== "web") return false;
    const container = resultsRef.current as unknown as HTMLElement | null;
    const first = container?.querySelector<HTMLElement>(WEB_FOCUSABLE_SELECTOR);
    if (!first) return false;
    first.focus();
    return true;
  }, []);

  // Desktop web keyboard: ↓ from the field enters the results, ↑/↓ walk them
  // (↑ on the first returns to the field), Esc clears the query. Enter on a
  // focused result opens it (RN-web Pressable). Never on native / TV.
  useEffect(() => {
    if (Platform.OS !== "web" || tv || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const input = inputRef.current as unknown as HTMLElement | null;
      const container = resultsRef.current as unknown as HTMLElement | null;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target === input) {
        if (event.key === "ArrowDown" && focusFirstResult()) event.preventDefault();
        else if (event.key === "Escape" && query.length > 0) {
          event.preventDefault();
          setQueryFromInputRef.current("");
        }
        return;
      }
      if (!container?.contains(target)) return;
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = Array.from(container.querySelectorAll<HTMLElement>(WEB_FOCUSABLE_SELECTOR));
      const index = items.indexOf(target);
      if (index < 0) return;
      event.preventDefault();
      if (event.key === "ArrowDown") {
        items[Math.min(items.length - 1, index + 1)]?.focus();
      } else if (index === 0) {
        input?.focus();
      } else {
        items[index - 1]?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusFirstResult, query.length, tv]);

  const submitQuery = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    remember(trimmed);
    // Desktop web: Enter commits the query and hands focus to the results so
    // ↑/↓ + Enter can pick one without the mouse.
    if (Platform.OS === "web" && !tv) focusFirstResult();
  };

  const busy = pending || lightSearching || ayahLoading;
  const showIdle = !rawHasQuery;
  const showLibraryHits = libraryHits.length > 0;
  const showLoading = rawHasQuery && busy && visibleGroups.length === 0 && !showLibraryHits;
  const showLibraryGroup =
    libraryHits.length > 0 && (filter === "all" || filter === LIBRARY_SEARCH_CATEGORY);
  const showEmpty = hasQuery && !busy && visibleGroups.length === 0 && libraryHits.length === 0;
  const showFilters = hasQuery && presentFilters.length > 0;
  // "All" on wide screens: category groups side by side. A single category:
  // its rows in a grid. TV keeps its two-column row grid.
  const groupColumns = sideFilters && filter === "all" && width >= 1200 ? 2 : 1;
  const rowColumns = tv
    ? 2
    : sideFilters && filter !== "all"
      ? width >= Breakpoints.xwide
        ? 3
        : 2
      : wideColumn && filter !== "all"
        ? 2
        : 1;

  const filterChips = [
    <Chip
      key="all"
      variant="solid"
      label={t("search.all")}
      count={totalCount}
      selected={filter === "all"}
      style={sideFilters ? styles.chipVertical : undefined}
      onPress={() => setFilter("all")}
    />,
    ...presentFilters.map((category) => (
      <Chip
        key={category}
        variant="solid"
        label={t(`search.cat.${category}`)}
        count={
          category === LIBRARY_SEARCH_CATEGORY
            ? libraryHits.length
            : (groups.find((g) => g.category === category)?.total ?? 0)
        }
        selected={filter === category}
        style={sideFilters ? styles.chipVertical : undefined}
        onPress={() => setFilter(category)}
      />
    )),
  ];

  const resultsBody = (
    <TvFocusGuide autoFocus={tv} style={styles.body}>
      <TvScrollView
        style={styles.body}
        contentContainerStyle={[styles.bodyContent, tv ? styles.bodyContentTv : null]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <View ref={resultsRef}>
          {showIdle ? (
            <SearchIdleState
              recent={recent}
              suggestions={SUGGESTIONS}
              tv={tv}
              onPick={runSuggestion}
              onClearRecent={clearRecent}
              // D68: recite a few words and the on-device listener finds the ayah.
              onReciteToFind={
                isReciteToFindAvailable() ? () => router.push(reciteToFindHref()) : undefined
              }
            />
          ) : visibleGroups.length > 0 || showLibraryGroup ? (
            <ResponsiveGrid columns={groupColumns} gap={Spacing.four}>
              {visibleGroups.map((group) => {
                const preview =
                  filter === "all" ? group.results.slice(0, PREVIEW_LIMIT) : group.results;
                const canSeeAll = filter === "all" && group.total > preview.length;
                const visual = categoryVisual[group.category];
                const showInlineQuranLoader =
                  group.category === "quran" &&
                  ayahLoading &&
                  (filter === "all" || filter === "quran");
                return (
                  <View key={group.category} style={styles.group}>
                    <View style={styles.groupHeader}>
                      <IconWell
                        icon={visual.icon}
                        size={15}
                        well={30}
                        tint={visual.tint}
                        background={visual.soft}
                      />
                      <ThemedText type="subtitle" style={styles.groupTitle}>
                        {t(`search.cat.${group.category}`)}
                      </ThemedText>
                      <ThemedText type="caption" themeColor="mutedForeground">
                        {ayahLoading && group.category === "quran"
                          ? t("search.searchingQuran")
                          : t("search.resultsCount", { count: group.total })}
                      </ThemedText>
                    </View>

                    {/* TV + wide screens: multi-column result grid uses the landscape width. */}
                    <View style={rowColumns > 1 ? styles.rowsGrid : styles.rows}>
                      {preview.map((result) => {
                        const row = (
                          <SearchResultRow
                            key={result.key}
                            result={result}
                            query={debounced}
                            visual={visual}
                            category={group.category}
                            tv={tv}
                            onPress={() => openResult(result)}
                          />
                        );
                        return rowColumns > 1 ? (
                          <View
                            key={result.key}
                            style={[styles.rowsGridCell, { width: `${100 / rowColumns}%` }]}
                          >
                            {row}
                          </View>
                        ) : (
                          row
                        );
                      })}
                    </View>

                    {showInlineQuranLoader ? (
                      <SkeletonPlaceholder
                        preset="rows"
                        count={2}
                        accessibilityLabel={t("search.searchingQuran")}
                      />
                    ) : null}

                    {canSeeAll ? (
                      <PressableScale
                        haptic="light"
                        accessibilityRole="button"
                        onPress={() => setFilter(group.category)}
                        style={[styles.seeAll, tv ? styles.seeAllTv : null]}
                      >
                        <ThemedText type="smallBold" style={{ color: colors.accentText }}>
                          {t("search.seeAllCount", { count: group.total })}
                        </ThemedText>
                        <SymbolView
                          name={chevronForwardIcon}
                          size={13}
                          tintColor={colors.accentText}
                        />
                      </PressableScale>
                    ) : null}
                  </View>
                );
              })}

              {showLibraryGroup ? (
                <View key={LIBRARY_SEARCH_CATEGORY} style={styles.group}>
                  <View style={styles.groupHeader}>
                    <IconWell
                      icon={categoryVisual.library.icon}
                      size={15}
                      well={30}
                      tint={categoryVisual.library.tint}
                      background={categoryVisual.library.soft}
                    />
                    <ThemedText type="subtitle" style={styles.groupTitle}>
                      {t("search.cat.library")}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="mutedForeground">
                      {t("search.resultsCount", { count: libraryHits.length })}
                    </ThemedText>
                  </View>
                  <View style={styles.rows}>
                    {(filter === "all" ? libraryHits.slice(0, PREVIEW_LIMIT) : libraryHits).map(
                      (entry) => (
                        <NavRow
                          key={entry.id}
                          icon={entry.icon}
                          label={entry.label}
                          onPress={() => {
                            remember(debounced || entry.label);
                            router.push(entry.route);
                          }}
                        />
                      ),
                    )}
                  </View>
                  {filter === "all" && libraryHits.length > PREVIEW_LIMIT ? (
                    <PressableScale
                      haptic="light"
                      accessibilityRole="button"
                      onPress={() => setFilter(LIBRARY_SEARCH_CATEGORY)}
                      style={[styles.seeAll, tv ? styles.seeAllTv : null]}
                    >
                      <ThemedText type="smallBold" style={{ color: colors.accentText }}>
                        {t("search.seeAllCount", { count: libraryHits.length })}
                      </ThemedText>
                    </PressableScale>
                  ) : null}
                </View>
              ) : null}

              {ayahLoading &&
              (filter === "all" || filter === "quran") &&
              !visibleGroups.some((g) => g.category === "quran") ? (
                <View style={styles.group}>
                  <View style={styles.groupHeader}>
                    <IconWell
                      icon={categoryVisual.quran.icon}
                      size={15}
                      well={30}
                      tint={categoryVisual.quran.tint}
                      background={categoryVisual.quran.soft}
                    />
                    <ThemedText type="subtitle" style={styles.groupTitle}>
                      {t("search.cat.quran")}
                    </ThemedText>
                    <ThemedText type="caption" themeColor="mutedForeground">
                      {t("search.searchingQuran")}
                    </ThemedText>
                  </View>
                  <SkeletonPlaceholder
                    preset="rows"
                    count={2}
                    accessibilityLabel={t("search.searchingQuran")}
                  />
                </View>
              ) : null}
            </ResponsiveGrid>
          ) : showLoading ? (
            <SearchLoading />
          ) : showEmpty ? (
            <EmptyState
              icon={{ ios: "magnifyingglass", android: "search", web: "search" }}
              title={t("search.noResultsTitle")}
              description={t("search.noResultsDesc")}
              actionLabel={t("search.findAnAyah")}
              onAction={() => router.push("/quran/search")}
              actionPreferredFocus={tv}
              secondaryActionLabel={t("search.browseLibrary")}
              onSecondaryAction={() => router.push("/library")}
            />
          ) : null}
        </View>
      </TvScrollView>
    </TvFocusGuide>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <Seo path="/search" />
      {/* Search bar */}
      <View
        style={[
          styles.header,
          tv ? styles.headerTv : null,
          columnStyle,
          { paddingTop: tv ? TvLayout.contentPaddingY : insets.top + Spacing.two },
        ]}
      >
        {/* TV: the remote Back/Menu button pops this screen — no on-screen Back. */}
        {tv ? null : (
          <IconButton
            accessibilityLabel={t("common.goBack")}
            onPress={() => goBackOrReplace(router, "/")}
            name={chevronBackIcon}
            size={19}
            tintColor={colors.accent}
            background={tokens.accentSoft}
            style={styles.backButton}
          />
        )}

        <SearchField
          ref={inputRef}
          value={query}
          onChangeText={setQueryFromInput}
          onSubmit={submitQuery}
          placeholder={t("search.placeholder")}
          autoFocus={!tv}
          style={styles.field}
          trailing={
            <>
              {/* TV: the in-app recognizer is phone-only; Android TV uses the system
                speech prompt instead (Apple TV keyboards have Siri dictation). */}
              {tv && tvVoice.available ? (
                <IconButton
                  accessibilityLabel={t("search.stt.dictate")}
                  onPress={() => void tvVoice.start(t("search.stt.dictate"))}
                  disabled={tvVoice.listening}
                  name={{ ios: "mic.fill", android: "mic", web: "mic" }}
                  size={18}
                  tintColor={colors.accent}
                  background={tokens.accentSoft}
                />
              ) : null}
              {stt.available && !tv ? (
                <VoiceInputButton
                  size="sm"
                  listening={stt.listening}
                  level={stt.level}
                  accessibilityLabel={
                    stt.listening ? t("search.stt.stopDictate") : t("search.stt.dictate")
                  }
                  accessibilityHint={stt.listening ? t("search.stt.listening") : undefined}
                  onPress={toggleVoiceSearch}
                />
              ) : null}
            </>
          }
        />
      </View>

      {/* Filter chips — horizontal strip on phones / TV; side list on wide screens. */}
      {showFilters && !sideFilters ? (
        <View style={[styles.filterWrap, columnStyle]}>
          {/* Horizontal chip strip: keep Left/Right inside the strip; Up/Down must
            stay free so the D-pad can reach the field above and results below. */}
          <TvFocusGuide autoFocus={tv} trapFocusLeft trapFocusRight>
            <TvScrollView
              ref={filterScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.filterRow, tv ? styles.filterRowTv : null]}
            >
              {filterChips}
            </TvScrollView>
          </TvFocusGuide>
        </View>
      ) : null}

      {sideFilters ? (
        <View style={[styles.wideBody, columnStyle]}>
          {showFilters ? <View style={styles.filterAside}>{filterChips}</View> : null}
          {resultsBody}
        </View>
      ) : wideColumn ? (
        <View style={[styles.body, columnStyle]}>{resultsBody}</View>
      ) : (
        resultsBody
      )}
    </View>
  );
}

function SearchLoading() {
  const { t } = useTranslation();
  return <SkeletonPlaceholder preset="rows" count={5} accessibilityLabel={t("search.searching")} />;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.three,
  },
  headerTv: {
    paddingHorizontal: TvLayout.contentPaddingX,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  field: { flex: 1 },
  filterWrap: { paddingBottom: Spacing.two },
  filterRow: {
    flexDirection: "row",
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
  },

  filterRowTv: {
    paddingHorizontal: TvLayout.contentPaddingX,
    // Room for the focus ring + scale so the strip does not clip it.
    paddingVertical: Spacing.one,
  },

  body: { flex: 1 },
  wideBody: { flex: 1, flexDirection: "row" },
  /** ≥1024: category filters as a vertical list on the start side. */
  filterAside: {
    width: 220,
    gap: Spacing.one,
    paddingStart: Spacing.four,
    paddingTop: Spacing.two,
  },
  /** Side filter list: full-width row (the chip caps its width for the strip). */
  chipVertical: {
    justifyContent: "space-between",
    maxWidth: "100%",
    borderRadius: Radius.md,
  },
  bodyContent: {
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.six,
  },
  bodyContentTv: {
    paddingHorizontal: TvLayout.contentPaddingX,
    paddingBottom: TvLayout.contentPaddingY,
  },
  group: { gap: Spacing.two },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    marginBottom: Spacing.one,
  },
  groupTitle: { flex: 1 },
  rows: { gap: Spacing.two },
  // Padding gutters keep exact halves (percent widths + `gap` would overflow).
  rowsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -Spacing.one,
  },
  rowsGridCell: {
    paddingHorizontal: Spacing.one,
    paddingBottom: Spacing.two,
  },
  seeAll: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    alignSelf: "flex-start",
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
  },
  seeAllTv: {
    minHeight: TvLayout.chipMinHeight,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
  },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/search");
