import en from "@/i18n/en.json";
import { SEARCH_FILTER_ORDER } from "@/lib/search-types";

describe("search category labels", () => {
  // The search screen renders `t(\`search.cat.${category}\`)` for every group header and
  // filter chip — a category without a catalog key shows the raw key (e.g. "search.cat.settings").
  // `parity.test.ts` then carries each `en` key to every locale.
  it.each(SEARCH_FILTER_ORDER)("en has search.cat.%s", (category) => {
    const labels: Record<string, string> = en.search.cat;
    expect(labels[category]).toEqual(expect.any(String));
  });
});
