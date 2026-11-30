import { describe, expect, it, vi } from "vitest";
import { SITE_URL } from "@/lib/site";
import { absoluteUrl, languageAlternates, localizedUrl, pageMetadata, readingMinutes } from "./seo";

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("@/messages/en");
  return {
    getTranslations: vi.fn(async ({ namespace }: { namespace: string }) =>
      createTranslator({ locale: "en", messages, namespace: namespace as never }),
    ),
  };
});

describe("URLs", () => {
  it("keeps absolute URLs and prefixes paths with the site origin", () => {
    expect(absoluteUrl("https://example.org/x")).toBe("https://example.org/x");
    expect(absoluteUrl("/")).toBe(SITE_URL);
    expect(absoluteUrl("/en/faq")).toBe(`${SITE_URL}/en/faq`);
  });

  it("prefixes every locale", () => {
    expect(localizedUrl("/features", "ar")).toBe(`${SITE_URL}/ar/features`);
  });

  it("lists every published locale plus x-default (English)", () => {
    const alt = languageAlternates("/faq");
    expect(alt["x-default"]).toBe(`${SITE_URL}/en/faq`);
    expect(Object.values(alt)).toContain(`${SITE_URL}/ar/faq`);
    expect(Object.values(alt)).toContain(`${SITE_URL}/ur/faq`);
  });
});

describe("pageMetadata", () => {
  it("suffixes short titles and uses the default OG card", async () => {
    const meta = await pageMetadata({
      locale: "en",
      path: "/faq",
      title: "FAQ",
      description: "Answers",
    });
    expect(meta.title).toBe("FAQ");
    expect(meta.alternates?.canonical).toBe(`${SITE_URL}/en/faq`);
    expect(meta.alternates).not.toHaveProperty("types");
    expect(meta.openGraph).toMatchObject({
      type: "website",
      title: "FAQ | Munib Tracker",
      url: `${SITE_URL}/en/faq`,
      images: [
        expect.objectContaining({
          url: "/en/opengraph-image",
          width: 1200,
          height: 630,
          alt: expect.stringContaining("Munib Tracker"),
        }),
      ],
    });
    expect(meta.openGraph).not.toHaveProperty("publishedTime");
    expect(meta.twitter).toMatchObject({ title: "FAQ | Munib Tracker" });
    expect(meta).not.toHaveProperty("robots");
  });

  it("emits branded or long titles as absolute", async () => {
    const branded = await pageMetadata({
      locale: "en",
      path: "/about",
      title: "About Munib Tracker",
      description: "d",
    });
    expect(branded.title).toEqual({ absolute: "About Munib Tracker" });
    const long = "A very long page title that would be cut off in search results";
    const longMeta = await pageMetadata({
      locale: "en",
      path: "/x",
      title: long,
      description: "d",
    });
    expect(longMeta.title).toEqual({ absolute: long });
    expect(longMeta.openGraph?.title).toBe(long);
  });

  it("adds article times, a custom image, noindex and the Markdown edition", async () => {
    const image = { url: "/img.png", width: 10, height: 10, alt: "Alt" };
    const meta = await pageMetadata({
      locale: "en",
      path: "/resources/salah/guide",
      title: "Guide",
      description: "d",
      type: "article",
      published: "2026-01-01",
      modified: "2026-02-01",
      image,
      noindex: true,
      markdown: true,
    });
    expect(meta.openGraph).toMatchObject({
      type: "article",
      publishedTime: "2026-01-01",
      modifiedTime: "2026-02-01",
      images: [image],
    });
    expect(meta.twitter).toMatchObject({ images: ["/img.png"] });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates?.types).toEqual({
      "text/markdown": `${SITE_URL}/en/resources/salah/guide.md`,
    });
  });

  it("falls back to the published time and skips Markdown outside English", async () => {
    const meta = await pageMetadata({
      locale: "ar",
      path: "/resources/salah/guide",
      title: "Guide",
      description: "d",
      type: "article",
      published: "2026-01-01",
      markdown: true,
    });
    expect(meta.openGraph).toMatchObject({ modifiedTime: "2026-01-01" });
    expect(meta.alternates?.canonical).toBe(`${SITE_URL}/ar/resources/salah/guide`);
    expect(meta.alternates).not.toHaveProperty("types");
  });
});

describe("readingMinutes", () => {
  it("is at least one minute and rounds at ~220 wpm", () => {
    expect(readingMinutes([])).toBe(1);
    expect(readingMinutes([Array(660).fill("word").join(" ")])).toBe(3);
  });
});
