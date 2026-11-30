import fs from "node:fs";
import path from "node:path";

import type { Href } from "expo-router";

import { searchGuideGroups } from "@/lib/search-guides";
import {
  type DynamicSearchHref,
  isDynamicSearchHref,
  type SearchNavigationDeps,
  searchResultTarget,
} from "@/lib/search-navigation";
import type { SearchHref, SearchResult } from "@/lib/search-types";
import { settingHref } from "@/lib/settings/routes";

const APP_DIR = path.join(__dirname, "..", "app");
const SEARCH_TYPES_SOURCE = fs.readFileSync(path.join(__dirname, "search-types.ts"), "utf8");

/** Every `"/…[param]…"` member of the `SearchHref` union, read from its source. */
const DYNAMIC_HREFS = [
  ...new Set([...SEARCH_TYPES_SOURCE.matchAll(/\|\s*"(\/[^"]*\[[^"]+\][^"]*)"/g)].map((m) => m[1])),
] as DynamicSearchHref[];

const paramNames = (href: string) => [...href.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);

const noZikrDeps: SearchNavigationDeps = {
  getZikrById: () => undefined,
  zikrQuranHref: () => null,
};

function hit(href: SearchHref, params?: Record<string, string>): SearchResult {
  return { key: `k:${href}`, category: "learn", title: "Title", href, params };
}

type ObjectHref = { pathname: string; params: Record<string, string> };
const asObject = (target: Href) => target as unknown as ObjectHref;

describe("searchResultTarget", () => {
  it("finds the dynamic routes of the SearchHref union", () => {
    expect(DYNAMIC_HREFS.length).toBeGreaterThan(20);
    expect(DYNAMIC_HREFS).toContain("/white-days/[topic]");
  });

  // Hadith and zikr hits have their own rules (covered below).
  const generic = DYNAMIC_HREFS.filter(
    (href) => href !== "/hadith/[collection]" && href !== "/zikr/detail/[id]",
  );

  it.each(DYNAMIC_HREFS)("%s has a route rule and a screen", (href) => {
    expect(isDynamicSearchHref(href)).toBe(true);
    expect(fs.existsSync(path.join(APP_DIR, `${href}.tsx`))).toBe(true);
  });

  it.each(generic)("%s opens with the hit's own segment values", (href) => {
    const params = Object.fromEntries(paramNames(href).map((name) => [name, `v-${name}`]));
    expect(asObject(searchResultTarget(hit(href, params), "query", noZikrDeps))).toEqual({
      pathname: href,
      params,
    });
  });

  it("opens the matched White Days topic, not the literal route pattern", () => {
    const target = searchResultTarget(
      hit("/white-days/[topic]", { topic: "how-to-observe" }),
      "white days",
      noZikrDeps,
    );
    expect(target).toEqual({
      pathname: "/white-days/[topic]",
      params: { topic: "how-to-observe" },
    });
  });

  it("routes every White Days guide hit to its topic", () => {
    const whiteDays = searchGuideGroups("white days", 50).learn.results.filter(
      (result) => result.href === "/white-days/[topic]",
    );
    expect(whiteDays.length).toBeGreaterThan(0);
    for (const result of whiteDays) {
      const target = asObject(searchResultTarget(result, "white days", noZikrDeps));
      expect(target.params.topic).toBe(result.params?.topic);
      expect(target.params.topic).not.toBe("");
    }
  });

  it.each([
    ["/jannah/[topic]", { topic: "about" }],
    ["/jahannam/[topic]", { topic: "introduction" }],
    ["/quran/[surah]", { surah: "1" }],
    ["/white-days/[topic]", { topic: "" }],
  ] as const)("falls back to %s defaults when the hit has no value", (href, params) => {
    expect(asObject(searchResultTarget(hit(href), "q", noZikrDeps)).params).toEqual(params);
  });

  it("keeps the ayah of a Qur'an hit and drops unrelated params", () => {
    expect(
      searchResultTarget(
        hit("/quran/[surah]", { surah: "2", ayah: "255", extra: "x" }),
        "",
        noZikrDeps,
      ),
    ).toEqual({ pathname: "/quran/[surah]", params: { surah: "2", ayah: "255" } });
    expect(
      asObject(
        searchResultTarget(hit("/sahaba/[id]", { id: "abu-bakr", extra: "x" }), "", noZikrDeps),
      ).params,
    ).toEqual({ id: "abu-bakr" });
  });

  it("primes the hadith reader with the trimmed query", () => {
    expect(
      searchResultTarget(
        hit("/hadith/[collection]", { collection: "bukhari" }),
        "  intention ",
        noZikrDeps,
      ),
    ).toEqual({
      pathname: "/hadith/[collection]",
      params: { collection: "bukhari", q: "intention" },
    });
  });

  it("opens a settings hit on its group screen focused on the setting", () => {
    const result: SearchResult = {
      key: "settings:timeFormat",
      category: "settings",
      title: "Time format",
      href: "/settings/appearance" as SearchHref,
      params: { focus: "timeFormat" },
    };
    expect(searchResultTarget(result, "time", noZikrDeps)).toBe(settingHref("timeFormat"));
  });

  it("passes static screens through unchanged", () => {
    expect(searchResultTarget(hit("/seerah"), "q", noZikrDeps)).toBe("/seerah");
    expect(searchResultTarget(hit("/quran/search?mode=root"), "q", noZikrDeps)).toBe(
      "/quran/search?mode=root",
    );
  });

  describe("zikr hits", () => {
    const zikrHit = hit("/zikr/detail/[id]", { id: "morning-1" });

    it("open the guided session at that zikr once the corpus is loaded", () => {
      const deps: SearchNavigationDeps = {
        getZikrById: (id) => ({ id, categoryId: "morning" }),
        zikrQuranHref: () => null,
      };
      expect(searchResultTarget(zikrHit, "q", deps)).toEqual({
        pathname: "/zikr/session/[category]",
        params: { category: "morning", start: "morning-1" },
      });
    });

    it("open the Qur'an reader for a Qur'an-backed zikr", () => {
      const quran = { pathname: "/quran/[surah]", params: { surah: "112" } } as Href;
      const deps: SearchNavigationDeps = {
        getZikrById: (id) => ({ id, categoryId: "morning" }),
        zikrQuranHref: () => quran,
      };
      expect(searchResultTarget(zikrHit, "q", deps)).toBe(quran);
    });

    it("keep the detail route while the corpus is cold", () => {
      expect(searchResultTarget(zikrHit, "q", noZikrDeps)).toEqual({
        pathname: "/zikr/detail/[id]",
        params: { id: "morning-1" },
      });
    });
  });
});
