import { describe, expect, it, vi } from "vitest";
import type { ComparePage } from "@/content/types";

/**
 * Adds one synthetic comparison (optional fields left out), a roadmap item and
 * an FAQ id with no catalog entry, so the Markdown builders' fallbacks run.
 */
vi.mock("@/content/compare", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/content/compare")>();
  const base = actual.COMPARE_PAGES[0] as ComparePage;
  const synthetic: ComparePage = {
    ...base,
    slug: "synthetic-comparison",
    title: "Synthetic comparison",
    apps: [
      { id: "munib", name: "Munib Tracker" },
      { id: "other", name: "Other app" },
    ] as ComparePage["apps"],
    summary: [{ title: "Verdict", text: "Keeps {unknownArg} as written for {appName}" }],
    table: [
      {
        group: "Group",
        rows: [
          {
            feature: "Prayer log",
            cells: {
              munib: { status: "yes", note: "free" },
            } as ComparePage["table"][number]["rows"][number]["cells"],
          },
        ],
      },
    ],
    bestFor: { munib: "Daily Salah" },
    strengths: { munib: ["Offline"] },
    body: [
      { type: "evidence", kind: "hadith", reference: "Muslim 1" },
      {
        type: "evidence",
        kind: "quran",
        arabic: "نص",
        translation: "Meaning",
        reference: "Qur'an 1:1",
        href: "https://my.munibtracker.app/quran/1",
        note: "Saheeh International",
      },
    ],
    sources: [],
    faqs: undefined as unknown as ComparePage["faqs"],
  };
  return { ...actual, COMPARE_PAGES: [...actual.COMPARE_PAGES, synthetic] };
});

vi.mock("@/content/munib-features", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/content/munib-features")>();
  return {
    ...actual,
    MUNIB_FEATURE_INVENTORY: [
      ...actual.MUNIB_FEATURE_INVENTORY,
      {
        id: "roadmap",
        title: "Roadmap group",
        items: [
          { name: "Future thing", detail: "Being built", status: "planned" },
          { name: "Bare item" },
        ],
      },
    ],
  };
});

vi.mock("@/lib/faq", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/faq")>();
  return { ...actual, FAQ_IDS: [...actual.FAQ_IDS, "no-such-faq"] };
});

import { buildLlmsFullTxt, pageMarkdown } from "./llms";

describe("llms Markdown fallbacks", () => {
  const page = pageMarkdown("/compare/synthetic-comparison") ?? "";

  it("keeps unknown catalog arguments and fills known ones", () => {
    expect(page).toContain("Keeps {unknownArg} as written for Munib Tracker");
  });

  it("leaves table cells empty for apps without a value", () => {
    expect(page).toContain("| Prayer log | Yes (free) |  |");
  });

  it("writes empty best-for and strengths for apps without them", () => {
    expect(page).toMatch(/## Other app\n\nBest for: \n/);
  });

  it("quotes evidence with and without translation, link and note", () => {
    expect(page).toContain("> — Muslim 1\n");
    expect(page).not.toContain("> Meaning\n>\n> — Muslim 1");
    expect(page).toContain(
      "> نص\n>\n> Meaning\n>\n> — Qur'an 1:1 (https://my.munibtracker.app/quran/1). Saheeh International",
    );
  });

  it("omits the sources and FAQ sections when the page has none", () => {
    const own = page.split("---")[0] ?? "";
    expect(own).not.toContain("## Sources");
    expect(own).not.toContain("## Questions and answers");
  });

  it("marks roadmap items and skips FAQ ids missing from the catalog", () => {
    const full = buildLlmsFullTxt();
    expect(full).toContain("- Future thing: Being built (Coming soon, not in the app yet)");
    expect(full).toContain("- Bare item\n");
    expect(full).not.toContain("no-such-faq");
  });
});
