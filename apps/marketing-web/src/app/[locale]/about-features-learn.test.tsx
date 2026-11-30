import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompareCell } from "@/content/types";
import { localizedUrl } from "@/lib/seo";
import { mergeMessages } from "@/messages";
import ar from "@/messages/ar";
import en from "@/messages/en";
import { renderWithIntl } from "@/test-support/intl";
import AboutPage, { generateMetadata as aboutMetadata } from "./about/page";
import FeaturesPage, { generateMetadata as featuresMetadata } from "./features/page";
import { generateMetadata as learnMetadata } from "./learn/page";

const state = vi.hoisted(() => ({
  devices: null as Record<string, CompareCell> | null,
  plannedGroup: false,
}));

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("@/messages/en");
  return {
    getLocale: vi.fn(async () => "en"),
    getTranslations: vi.fn(async (arg: string | { namespace: string }) =>
      createTranslator({
        locale: "en",
        messages,
        namespace: (typeof arg === "string" ? arg : arg.namespace) as never,
      }),
    ),
  };
});

// Device rows and roadmap items are data; these hooks let a test reshape them.
vi.mock("@/content/compare/devices", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/content/compare/devices")>();
  return {
    ...actual,
    get MUNIB_DEVICES() {
      return state.devices ?? actual.MUNIB_DEVICES;
    },
  };
});
vi.mock("@/content/munib-features", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/content/munib-features")>();
  return {
    ...actual,
    getFeatureInventory: (...args: Parameters<typeof actual.getFeatureInventory>) => {
      const groups = actual.getFeatureInventory(...args);
      if (!state.plannedGroup) return groups;
      return [
        ...groups,
        {
          id: "next",
          title: "Next",
          items: [
            { name: "Prayer journal export", detail: "PDF of your journal", status: "planned" },
          ],
        },
      ];
    },
  };
});

afterEach(() => {
  state.devices = null;
  state.plannedGroup = false;
});

describe("generateMetadata", () => {
  it.each([
    ["about", aboutMetadata, "/about", 'What "Munib" Means'],
    ["features", featuresMetadata, "/features", "Features — Salah, Qaza"],
    ["learn", learnMetadata, "/learn", "Islamic Learning Library"],
  ])("%s builds a canonical URL and catalog title", async (_name, generate, path, title) => {
    const metadata = await generate();
    expect(metadata.alternates?.canonical).toBe(localizedUrl(path, "en"));
    const text =
      typeof metadata.title === "string"
        ? metadata.title
        : (metadata.title as { absolute: string }).absolute;
    expect(text).toContain(title);
    expect(String(metadata.description)).not.toMatch(/\{appName\}/);
  });
});

describe("AboutPage", () => {
  it("names the translator under each ayah on English pages", () => {
    renderWithIntl(<AboutPage />);
    expect(screen.getAllByText(/Translation: Pickthall/).length).toBeGreaterThan(0);
  });

  it("shows the Arabic ayahs alone on Arabic pages", () => {
    render(
      <NextIntlClientProvider locale="ar" messages={mergeMessages(en, ar)} timeZone="UTC">
        <AboutPage />
      </NextIntlClientProvider>,
    );
    const figures = screen.getAllByRole("figure").filter((f) => f.querySelector('[lang="ar"]'));
    expect(figures.length).toBeGreaterThan(0);
    for (const figure of figures) {
      expect(within(figure).queryByRole("blockquote")).toBeNull();
      expect(figure.querySelector("figcaption")?.textContent).not.toContain("·");
    }
  });
});

describe("FeaturesPage", () => {
  it("lists device rows with and without notes", () => {
    state.devices = {
      web: { text: "Any browser" },
      pwa: { status: "yes" },
      ios: { status: "yes", note: "iPhone and iPad note" },
      android: { status: "yes" },
      appleWatch: { status: "partial", note: "Watch note" },
      wearOs: { status: "partial" },
      appleTv: { status: "yes" },
      androidTv: { status: "yes" },
      widgets: { status: "yes" },
      liveActivities: { status: "yes" },
    };
    renderWithIntl(<FeaturesPage />);
    const section = document.getElementById("available-on");
    if (!section) throw new Error("missing devices section");
    const web = within(section).getByText("Web app (any browser)").closest("li");
    expect(web?.querySelectorAll("span > span")).toHaveLength(1);
    expect(within(section).getByText("iPhone and iPad note")).toBeInTheDocument();
    expect(within(section).getAllByText("Companion")).toHaveLength(2);
  });

  it("shows the roadmap only when something is planned", () => {
    const { unmount } = renderWithIntl(<FeaturesPage />);
    expect(screen.queryByRole("heading", { name: "On the roadmap" })).toBeNull();
    unmount();
    state.plannedGroup = true;
    renderWithIntl(<FeaturesPage />);
    const roadmap = document.getElementById("roadmap");
    if (!roadmap) throw new Error("missing roadmap");
    expect(within(roadmap).getByText("Prayer journal export")).toBeInTheDocument();
    expect(within(roadmap).getByText("PDF of your journal")).toBeInTheDocument();
  });
});
