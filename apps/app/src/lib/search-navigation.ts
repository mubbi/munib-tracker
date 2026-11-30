/**
 * Where a universal-search hit opens. Pure (no router, no corpus imports) so
 * every {@link SearchHref} is covered by a type-checked table and unit tests,
 * instead of a hand-maintained `switch` in the screen.
 */

import type { Href } from "expo-router";

import type { SearchHref, SearchResult } from "@/lib/search-types";
import { settingHref } from "@/lib/settings/routes";

/** Every dynamic route a search hit can open (`/x/[param]`). */
export type DynamicSearchHref = Extract<SearchHref, `${string}[${string}]${string}`>;

/** The bracketed segment names of a route pattern: `"/quran/[surah]"` → `"surah"`. */
type RouteParamName<Route extends string> = Route extends `${string}[${infer Param}]${infer Rest}`
  ? Param | RouteParamName<Rest>
  : never;

/**
 * Default for each dynamic segment when a hit carries no value for it. Typed
 * over every dynamic {@link SearchHref}: adding one to the union without a row
 * here is a compile error — the gap that once pushed `/white-days/[topic]`
 * literally, without its topic.
 */
const ROUTE_PARAM_DEFAULTS: {
  readonly [Route in DynamicSearchHref]: Readonly<Record<RouteParamName<Route>, string>>;
} = {
  "/quran/[surah]": { surah: "1" },
  "/hadith/[collection]": { collection: "" },
  "/dua/detail/[id]": { id: "" },
  "/zikr/detail/[id]": { id: "" },
  "/duroods/[id]": { id: "" },
  // Hub-less Learn guides open on their first topic.
  "/jannah/[topic]": { topic: "about" },
  "/jahannam/[topic]": { topic: "introduction" },
  "/last-day/[topic]": { topic: "" },
  "/salah-guide/[topic]": { topic: "" },
  "/battles/[topic]": { topic: "" },
  "/taharah/[topic]": { topic: "" },
  "/prophets/[topic]": { topic: "" },
  "/aqeedah/[topic]": { topic: "" },
  "/learn-dua/[topic]": { topic: "" },
  "/learn-quran/[topic]": { topic: "" },
  "/ruqyah/[topic]": { topic: "" },
  "/eid/[topic]": { topic: "" },
  "/friday/[topic]": { topic: "" },
  "/white-days/[topic]": { topic: "" },
  "/new-muslim/[topic]": { topic: "" },
  "/laylat-al-qadr/[topic]": { topic: "" },
  "/finance/[topic]": { topic: "" },
  "/zakat/[topic]": { topic: "" },
  "/fidyah/[topic]": { topic: "" },
  "/janazah/[topic]": { topic: "" },
  "/hajj/[topic]": { topic: "" },
  "/sahaba/[id]": { id: "" },
  "/fiqh/[id]": { id: "" },
  "/quran/roots/[root]": { root: "" },
};

/** Optional (non-segment) params a dynamic route forwards when the hit has them. */
const ROUTE_OPTIONAL_PARAMS: Partial<Record<DynamicSearchHref, readonly string[]>> = {
  // Ayah hits scroll the reader to the verse.
  "/quran/[surah]": ["ayah"],
};

/** True for a route pattern with `[param]` segments. */
export function isDynamicSearchHref(href: SearchHref): href is DynamicSearchHref {
  return Object.hasOwn(ROUTE_PARAM_DEFAULTS, href);
}

/** The minimal zikr shape needed to open a zikr hit in its guided session. */
export type SearchZikrLookup = (id: string) => { id: string; categoryId: string } | undefined;

export interface SearchNavigationDeps {
  /** Zikr corpus lookup (`getZikrById`); `undefined` while the corpus is cold. */
  getZikrById: SearchZikrLookup;
  /** Qur'an reader href for a Qur'an-backed zikr (`zikrQuranHref`), else `null`. */
  zikrQuranHref: (zikrId: string) => Href | null;
}

function dynamicTarget(route: DynamicSearchHref, params: Record<string, string> = {}): Href {
  const out: Record<string, string> = {};
  for (const [name, fallback] of Object.entries(ROUTE_PARAM_DEFAULTS[route])) {
    out[name] = params[name] || fallback;
  }
  for (const name of ROUTE_OPTIONAL_PARAMS[route] ?? []) {
    const value = params[name];
    if (value) out[name] = value;
  }
  return { pathname: route, params: out } as Href;
}

/**
 * The router target for a search hit. `query` is what the user typed (trimmed
 * here); the hadith reader opens with it so the in-collection search is primed.
 */
export function searchResultTarget(
  result: Pick<SearchResult, "category" | "href" | "params">,
  query: string,
  deps: SearchNavigationDeps,
): Href {
  if (result.category === "settings") {
    // The row's group screen, scrolled to (and highlighting) the setting.
    return settingHref(result.params?.focus ?? "") as Href;
  }
  const { href, params } = result;
  if (href === "/hadith/[collection]") {
    return {
      pathname: href,
      params: { collection: params?.collection ?? "", q: query.trim() },
    } as Href;
  }
  if (href === "/zikr/detail/[id]") {
    // B-68: a zikr row opens in the guided session at that zikr; Qur'an-backed
    // zikr open the reader, and rows whose corpus has not loaded keep the detail route.
    const zikrId = params?.id ?? "";
    const quran = deps.zikrQuranHref(zikrId);
    if (quran) return quran;
    const item = deps.getZikrById(zikrId);
    if (item) {
      return {
        pathname: "/zikr/session/[category]",
        params: { category: item.categoryId, start: item.id },
      } as Href;
    }
    return dynamicTarget(href, params);
  }
  if (isDynamicSearchHref(href)) return dynamicTarget(href, params);
  // Static screens (incl. `/quran/search?mode=root` and settings group paths).
  return href as Href;
}
