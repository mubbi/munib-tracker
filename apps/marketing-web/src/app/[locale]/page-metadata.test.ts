import type { Metadata } from "next";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { localizedUrl } from "@/lib/seo";
import en from "@/messages/en";

/**
 * `generateMetadata()` reads the request locale and the page's catalog via
 * `next-intl/server`; in tests both resolve from the English catalog.
 */
vi.mock("next-intl/server", async () => {
  const { createTranslator: create } = await import("next-intl");
  const { default: messages } = await import("@/messages/en");
  return {
    getLocale: vi.fn(async () => "en"),
    getTranslations: vi.fn(async (arg: string | { namespace: string }) =>
      create({
        locale: "en",
        messages,
        namespace: (typeof arg === "string" ? arg : arg.namespace) as never,
      }),
    ),
  };
});

type MetadataPage = { generateMetadata: () => Promise<Metadata> };

const APP_NAME = "Munib Tracker";

/** Catalog meta strings, formatted the way each page formats them. */
function meta(namespace: string, key: "title" | "description"): string {
  const t = createTranslator({ locale: "en", messages: en, namespace: namespace as never });
  return (t as unknown as (k: string, v: object) => string)(key, { appName: APP_NAME });
}

/** Title as `pageMetadata()` emits it: plain, or `absolute` when branded / long. */
function titleText(title: Metadata["title"]): string {
  if (typeof title === "string") return title;
  return (title as { absolute: string }).absolute;
}

const PAGES: [string, () => Promise<MetadataPage>, string, string][] = [
  ["home", () => import("./page"), "home.meta", "/"],
  ["compare hub", () => import("./compare/page"), "compareHub.meta", "/compare"],
  ["download", () => import("./download/page"), "download.meta", "/download"],
  ["faq", () => import("./faq/page"), "faq.meta", "/faq"],
  ["audiences hub", () => import("./for/page"), "audiencesHub.meta", "/for"],
  ["how it works", () => import("./how-it-works/page"), "howItWorks.meta", "/how-it-works"],
  ["press", () => import("./press/page"), "press.meta", "/press"],
  ["privacy", () => import("./privacy/page"), "privacy.meta", "/privacy"],
  ["resources hub", () => import("./resources/page"), "resourcesHub.meta", "/resources"],
  ["terms", () => import("./terms/page"), "terms.meta", "/terms"],
  ["why", () => import("./why-munib-tracker/page"), "why.meta", "/why-munib-tracker"],
];

describe("page generateMetadata", () => {
  it.each(PAGES)(
    "%s builds its title, description and canonical URL from the catalog",
    async (_, load, namespace, path) => {
      const { generateMetadata } = await load();
      const metadata = await generateMetadata();

      const title = meta(namespace, "title");
      const description = meta(namespace, "description");
      expect(titleText(metadata.title)).toBe(title);
      expect(metadata.description).toBe(description);
      // ICU placeholders are filled in, never leaked.
      expect(`${title} ${description}`).not.toMatch(/\{appName\}/);
      expect(metadata.alternates?.canonical).toBe(localizedUrl(path, "en"));
      expect(metadata.openGraph?.url).toBe(localizedUrl(path, "en"));
    },
  );

  it("fills the app name into the home, download and press metadata", async () => {
    for (const load of [() => import("./page"), () => import("./download/page")]) {
      const { generateMetadata } = (await load()) as MetadataPage;
      expect(titleText((await generateMetadata()).title)).toContain(APP_NAME);
    }
    const press = (await import("./press/page")) as MetadataPage;
    expect((await press.generateMetadata()).description).toContain(APP_NAME);
  });
});
