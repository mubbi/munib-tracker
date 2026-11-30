import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Block } from "@/content/types";
import { renderWithIntl } from "@/test-support/intl";
import { Blocks, blockText, Note, slugify, tableOfContents } from "./blocks";

describe("slugify", () => {
  it("makes an ASCII slug from Latin text", () => {
    expect(slugify("  What’s the Qaza rule? ")).toBe("whats-the-qaza-rule");
  });

  it("keeps non-Latin letters when there is no ASCII", () => {
    expect(slugify("صلاة الفجر")).toBe("صلاة-الفجر");
    expect(slugify("— نماز ٢ —")).toBe("نماز-٢");
  });
});

describe("tableOfContents", () => {
  it("lists only h2s, with explicit ids winning over slugs", () => {
    const blocks: Block[] = [
      { type: "h2", text: "First part" },
      { type: "p", text: "Body" },
      { type: "h3", text: "Sub" },
      { type: "h2", text: "Second", id: "custom" },
    ];
    expect(tableOfContents(blocks)).toEqual([
      { id: "first-part", text: "First part" },
      { id: "custom", text: "Second" },
    ]);
  });
});

describe("blockText", () => {
  it("collects the plain text of every block type", () => {
    const blocks = [
      { type: "p", text: "para" },
      { type: "h2", text: "heading" },
      { type: "h3", text: "sub" },
      { type: "ul", items: ["u1", "u2"] },
      { type: "ol", items: ["o1"] },
      { type: "evidence", kind: "quran", translation: "meaning", reference: "Q 1:1" },
      { type: "evidence", kind: "hadith", arabic: "نص", reference: "Bukhari 1" },
      { type: "note", tone: "info", title: "Tip", text: "note body" },
      { type: "note", tone: "app", text: "untitled" },
      { type: "steps", items: [{ title: "s1", text: "t1" }] },
      { type: "table", head: ["h1", "h2"], rows: [["a", "b"]] },
      { type: "unknown" },
    ] as unknown as Block[];
    expect(blockText(blocks)).toEqual([
      "para",
      "heading",
      "sub",
      "u1",
      "u2",
      "o1",
      "meaning",
      "Tip",
      "note body",
      "",
      "untitled",
      "s1",
      "t1",
      "h1",
      "h2",
      "a",
      "b",
    ]);
  });
});

describe("Note", () => {
  it("uses the tone's default label without a title", () => {
    renderWithIntl(<Note tone="scholar" text="Differences of opinion exist." />);
    expect(screen.getByText("Ask a scholar")).toBeInTheDocument();
    expect(screen.getByText("Differences of opinion exist.")).toBeInTheDocument();
  });

  it("interpolates the app name for the app tone and prefers an explicit title", () => {
    const { rerender } = renderWithIntl(<Note tone="app" text="x" />);
    expect(screen.getByText("In Munib Tracker")).toBeInTheDocument();
    rerender(<Note tone="info" title="Custom" text="x" />);
    expect(screen.getByText("Custom")).toBeInTheDocument();
    expect(screen.queryByText("Tip")).not.toBeInTheDocument();
  });
});

describe("Blocks", () => {
  it("renders headings, lists, steps and notes", () => {
    const { container } = renderWithIntl(
      <Blocks
        blocks={[
          { type: "p", text: "Intro **bold**" },
          { type: "h2", text: "A heading" },
          { type: "h2", text: "Anchored", id: "anchor" },
          { type: "h3", text: "Sub heading" },
          { type: "ul", items: ["Bullet one"] },
          { type: "ol", items: ["Number one"] },
          { type: "note", tone: "info", text: "A tip" },
          {
            type: "steps",
            items: [
              { title: "Step A", text: "Do A" },
              { title: "Step B", text: "Do B" },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByRole("heading", { level: 2, name: "A heading" })).toHaveAttribute(
      "id",
      "a-heading",
    );
    expect(screen.getByRole("heading", { level: 2, name: "Anchored" })).toHaveAttribute(
      "id",
      "anchor",
    );
    expect(screen.getByRole("heading", { level: 3, name: "Sub heading" })).toBeInTheDocument();
    expect(container.querySelector("ul.list-disc")).toHaveTextContent("Bullet one");
    expect(container.querySelector("ol.list-decimal")).toHaveTextContent("Number one");
    expect(screen.getByText("Tip")).toBeInTheDocument();
    expect(screen.getByText("Step B").closest("li")).toHaveTextContent("2Step BDo B");
  });

  it("renders evidence with Arabic, a translation, an app link and a note", () => {
    renderWithIntl(
      <Blocks
        blocks={[
          {
            type: "evidence",
            kind: "quran",
            arabic: "بِسْمِ اللَّهِ",
            translation: "In the name of Allah",
            translationLang: "en",
            reference: "Qur'an 1:1",
            href: "https://my.munibtracker.app/quran/1/1",
            note: "Saheeh International",
          },
        ]}
      />,
    );
    const figure = screen.getByRole("figure");
    expect(within(figure).getByText("Qur'an")).toBeInTheDocument();
    expect(within(figure).getByText("بِسْمِ اللَّهِ")).toHaveAttribute("dir", "rtl");
    const quote = within(figure).getByText("In the name of Allah");
    expect(quote).toHaveAttribute("lang", "en");
    expect(quote).toHaveAttribute("dir", "auto");
    const link = within(figure).getByRole("link", { name: "Qur'an 1:1" });
    expect(link.getAttribute("href")).toMatch(/quran\/1\/1\?.*utm_campaign=content_link/);
    expect(figure).toHaveTextContent("· Saheeh International");
  });

  it("links external evidence in a new tab and leaves unlinked references plain", () => {
    renderWithIntl(
      <Blocks
        blocks={[
          {
            type: "evidence",
            kind: "hadith",
            translation: "Deeds are by intentions",
            reference: "Bukhari 1",
            href: "https://sunnah.com/bukhari:1",
          },
          { type: "evidence", kind: "hadith", arabic: "إنما الأعمال", reference: "Muslim 1907" },
        ]}
      />,
    );
    const [linked, plain] = screen.getAllByRole("figure");
    if (!linked || !plain) throw new Error("missing figures");
    expect(within(linked).getByRole("link", { name: "Bukhari 1" })).toHaveAttribute(
      "target",
      "_blank",
    );
    expect(within(linked).getByText("Deeds are by intentions")).not.toHaveAttribute("dir");
    expect(within(linked).queryByText("إنما الأعمال")).not.toBeInTheDocument();
    expect(within(plain).queryByRole("link")).not.toBeInTheDocument();
    expect(within(plain).queryByRole("blockquote")).not.toBeInTheDocument();
    expect(within(plain).getByText("Muslim 1907").tagName).toBe("SPAN");
    expect(within(plain).queryByText(/·/)).not.toBeInTheDocument();
  });

  it("renders tables with and without a caption and skips unknown blocks", () => {
    const { container } = renderWithIntl(
      <Blocks
        blocks={
          [
            {
              type: "table",
              caption: "Prayer times",
              head: ["Salah", "Rakat"],
              rows: [["Fajr", "2"]],
            },
            { type: "table", head: ["A"], rows: [["x"]] },
            { type: "mystery", text: "hidden" },
          ] as unknown as Block[]
        }
      />,
    );
    const [withCaption, withoutCaption] = screen.getAllByRole("table");
    if (!withCaption || !withoutCaption) throw new Error("missing tables");
    expect(within(withCaption).getByText("Prayer times").tagName).toBe("CAPTION");
    expect(within(withCaption).getByRole("columnheader", { name: "Rakat" })).toBeInTheDocument();
    expect(within(withCaption).getByRole("cell", { name: "Fajr" })).toHaveClass("font-medium");
    expect(withoutCaption.querySelector("caption")).toBeNull();
    expect(container).not.toHaveTextContent("hidden");
  });
});
