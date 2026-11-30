import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageHero } from "@/components/content/page-hero";
import { TryFeature, TryFeatureLink } from "@/components/content/try-feature";
import { getAudience } from "@/content/audiences";
import { getComparison } from "@/content/compare";
import { getFeature } from "@/content/features";
import { ARTICLES, articleHref, getArticle } from "@/content/resources";
import type { Article, AudiencePage, ComparePage, FeaturePage, FeatureSlug } from "@/content/types";
import { renderWithIntl } from "@/test-support/intl";
import { ArticleTemplate } from "./article-template";
import { AudienceTemplate } from "./audience-template";
import { CompareTemplate } from "./compare-template";
import { FeatureTemplate } from "./feature-template";

const planned = vi.hoisted(() => ({ items: null as unknown[] | null }));

// Lets a test pretend a roadmap item exists without editing the real inventory.
vi.mock("@/content/munib-features", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/content/munib-features")>();
  return {
    ...actual,
    get PLANNED_FEATURES() {
      return planned.items ?? actual.PLANNED_FEATURES;
    },
  };
});

afterEach(() => {
  planned.items = null;
});

function feature(slug: string): FeaturePage {
  const f = getFeature(slug, "en");
  if (!f) throw new Error(`missing feature ${slug}`);
  return f;
}

function comparison(slug: string): ComparePage {
  const c = getComparison(slug, "en");
  if (!c) throw new Error(`missing comparison ${slug}`);
  return c;
}

function audience(slug: string): AudiencePage {
  const a = getAudience(slug, "en");
  if (!a) throw new Error(`missing audience ${slug}`);
  return a;
}

function article(): Article {
  const first = ARTICLES[0];
  const a = first && getArticle(first.category, first.slug, "en");
  if (!a) throw new Error("missing article");
  return a;
}

const section = (id: string) => document.getElementById(id);

describe("FeatureTemplate variants", () => {
  it("shows a summary card instead of a screenshot when there is no hero or gallery", () => {
    const base = feature("hadith");
    renderWithIntl(
      <FeatureTemplate
        feature={{ ...base, hero: null, gallery: undefined, notes: undefined, guides: undefined }}
      />,
    );
    expect(screen.getByText("Free · No ads · In the app")).toBeInTheDocument();
    for (const g of base.whatItDoes.groups.slice(0, 4)) {
      expect(screen.getAllByText(g.title).length).toBeGreaterThanOrEqual(2);
    }
    expect(section("why")?.querySelector("img")).toBeNull();
    expect(section("screenshots")).toBeNull();
  });

  it("sizes a non-phone first screenshot to its frame and skips an empty gallery", () => {
    const base = feature("salah-tracker");
    renderWithIntl(
      <FeatureTemplate feature={{ ...base, gallery: [{ key: "tv-home", caption: "On TV" }] }} />,
    );
    const why = section("why");
    if (!why) throw new Error("missing why section");
    expect(why.querySelector(".items-center")).toHaveClass("lg:grid-cols-2");
    expect(within(why).getByRole("img")).toBeInTheDocument();
    expect(section("screenshots")).toBeNull();
  });

  it("uses the practice preview as the Quran practice hero", () => {
    renderWithIntl(<FeatureTemplate feature={feature("quran-practice")} />);
    expect(screen.queryByText("Free · No ads · In the app")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      feature("quran-practice").title,
    );
  });
});

describe("CompareTemplate variants", () => {
  it("resolves related hrefs to feature, comparison, guide and hub cards, dropping unknowns", () => {
    const base = comparison("munib-tracker-vs-muslim-pro");
    const guide = ARTICLES[0];
    if (!guide) throw new Error("missing article");
    renderWithIntl(
      <CompareTemplate
        page={{
          ...base,
          related: [
            "/features/salah-tracker",
            "/features/not-a-feature",
            "/compare/munib-tracker-vs-athan",
            "/compare/not-a-comparison",
            articleHref(guide),
            "/compare",
            "/somewhere-else",
          ],
          strengths: {},
          body: undefined,
        }}
      />,
    );
    const related = section("related");
    if (!related) throw new Error("missing related section");
    const links = within(related)
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(links).toEqual([
      "/en/features/salah-tracker",
      "/en/compare/munib-tracker-vs-athan",
      `/en${articleHref(guide)}`,
      "/en/compare",
    ]);
    expect(within(related).getByText("All comparisons")).toBeInTheDocument();
    const strengths = section("strengths");
    expect(strengths?.querySelectorAll("li")).toHaveLength(0);
  });

  it("drops the related section when nothing resolves and lays out roundups in three columns", () => {
    const base = comparison("best-salah-tracker-apps");
    renderWithIntl(<CompareTemplate page={{ ...base, related: [] }} />);
    expect(section("related")).toBeNull();
    expect(section("strengths")?.querySelector(".lg\\:grid-cols-3")).not.toBeNull();
  });

  it("renders a long-form body when the page has one", () => {
    const base = comparison("munib-tracker-vs-muslim-pro");
    renderWithIntl(
      <CompareTemplate page={{ ...base, body: [{ type: "h2", text: "Extra detail heading" }] }} />,
    );
    expect(screen.getByRole("heading", { name: "Extra detail heading" })).toBeInTheDocument();
  });

  it("explains roadmap items when the inventory has planned features", () => {
    planned.items = [{ id: "x" }, { id: "y" }];
    renderWithIntl(<CompareTemplate page={comparison("munib-tracker-vs-muslim-pro")} />);
    expect(screen.getByText(/marks Munib Tracker features on our roadmap/)).toBeInTheDocument();
    expect(screen.getByText(/plus 2 on our roadmap/)).toBeInTheDocument();
  });

  it("uses the plain intros when nothing is planned", () => {
    planned.items = [];
    renderWithIntl(<CompareTemplate page={comparison("munib-tracker-vs-muslim-pro")} />);
    expect(screen.queryByText(/on our roadmap/)).not.toBeInTheDocument();
    expect(screen.getByText(/features in Munib Tracker, grouped by area/)).toBeInTheDocument();
  });
});

describe("ArticleTemplate variants", () => {
  it("falls back to the Guides crumb and hides the tie-in, FAQ, contents and related", () => {
    const base = article();
    renderWithIntl(
      <ArticleTemplate
        article={{
          ...base,
          category: "not-a-category" as Article["category"],
          appTieIn: { ...base.appTieIn, feature: "not-a-feature" as FeatureSlug },
          faqs: undefined,
          related: [],
          body: [
            { type: "h2", text: "Only heading" },
            { type: "p", text: "Body text" },
          ],
          sources: [{ label: "External source", url: "https://example.org/source" }],
        }}
      />,
    );
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("Guides")).toBeInTheDocument();
    expect(screen.queryByText(/^Try it: /)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Frequently asked questions" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Keep reading" })).toBeNull();
    expect(screen.getByRole("link", { name: "External source" })).toHaveAttribute(
      "target",
      "_blank",
    );
  });

  it("links related guides and features, skipping unknown hrefs", () => {
    const base = article();
    const other = ARTICLES[1];
    if (!other) throw new Error("missing second article");
    renderWithIntl(
      <ArticleTemplate
        article={{
          ...base,
          related: [
            articleHref(other),
            "/features/salah-tracker",
            "/features/not-a-feature",
            "/elsewhere",
          ],
          sources: [{ label: "App source", url: "https://my.munibtracker.app/quran/2/286" }],
        }}
      />,
    );
    const heading = screen.getByRole("heading", { name: "Keep reading" });
    const cards = within(heading.parentElement as HTMLElement)
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(cards).toEqual([`/en${articleHref(other)}`, "/en/features/salah-tracker"]);
    const appLink = screen.getByRole("link", { name: "App source" });
    expect(appLink.getAttribute("href")).toContain("utm_campaign=content_link");
  });

  it.each([
    ["a feature without a hero screen", "hadith"],
    ["a feature whose hero is not a phone", "widgets-and-devices"],
  ])("shows the tie-in without a screenshot for %s", (_label, slug) => {
    const base = article();
    const tieIn = feature(slug);
    renderWithIntl(
      <ArticleTemplate
        article={{ ...base, appTieIn: { ...base.appTieIn, feature: slug as FeatureSlug } }}
      />,
    );
    const title = screen.getByText(`Try it: ${tieIn.navLabel}`);
    const box = title.closest("aside")?.parentElement?.parentElement;
    expect(box).not.toHaveClass("grid");
    expect(box?.querySelector("img")).toBeNull();
  });
});

describe("AudienceTemplate variants", () => {
  it("renders helps without features, with or without a link, and hides optional sections", () => {
    const base = audience("new-muslims");
    renderWithIntl(
      <AudienceTemplate
        page={{
          ...base,
          gallery: undefined,
          limits: undefined,
          guides: [],
          helps: [
            { title: "Library help", text: "Read more", href: "/resources" },
            { title: "Plain help", text: "No link here" },
          ],
        }}
      />,
    );
    const helps = section("how-it-helps");
    if (!helps) throw new Error("missing helps section");
    expect(within(helps).getByRole("link", { name: /Open the learning library/ })).toHaveAttribute(
      "href",
      "/en/resources",
    );
    expect(within(helps).getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByText("Good to know")).not.toBeInTheDocument();
    expect(section("guides")).toBeNull();
  });
});

describe("PageHero", () => {
  it("renders without an eyebrow, intro, meta, actions or visual", () => {
    renderWithIntl(<PageHero crumbs={[{ name: "Features", href: "/features" }]} title="Bare" />);
    const h1 = screen.getByRole("heading", { level: 1, name: "Bare" });
    expect(h1).toHaveClass("mt-8");
    expect(h1.nextElementSibling).toBeNull();
    expect(h1.closest("header")?.querySelector("img")).toBeNull();
  });

  it("renders the eyebrow, intro and a custom visual", () => {
    renderWithIntl(
      <PageHero
        crumbs={[]}
        eyebrow="Eyebrow text"
        title="Full"
        intro={<p>Intro text</p>}
        visual={<span>Visual</span>}
      />,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("mt-3");
    expect(screen.getByText("Eyebrow text")).toBeInTheDocument();
    expect(screen.getByText("Intro text")).toBeInTheDocument();
    expect(screen.getByText("Visual")).toBeInTheDocument();
  });
});

describe("TryFeature", () => {
  it("says a phone-only feature needs the app and shows no web link", () => {
    renderWithIntl(<TryFeature slug="salah-focus-lock" />);
    expect(screen.getByText("This feature needs the iPhone or Android app.")).toBeInTheDocument();
    expect(screen.queryByText("Try it free in your browser")).not.toBeInTheDocument();
  });

  it("offers the web app for other features", () => {
    renderWithIntl(<TryFeature slug="salah-tracker" />);
    expect(screen.getByRole("link", { name: /Try it free in your browser/ })).toHaveAttribute(
      "href",
      expect.stringContaining("utm_content=salah-tracker"),
    );
  });

  it("renders no tie-in link for a phone-only feature", () => {
    const { container } = renderWithIntl(<TryFeatureLink slug="salah-focus-lock" />);
    expect(container).toBeEmptyDOMElement();
  });
});
