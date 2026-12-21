// Mushaf line layout — Madani 15-line Hafs (604 pages).
// Source: zonetecde/mushaf-layout (QPC V2 glyphs + Unicode words).
// Normalized to internal schema for offline mushaf rendering.

import { join } from "node:path";

import { fetchJSON } from "./fetch.mjs";
import { ASSETS_DATA_DIR, datasetEntry, writeCompactJSON, writeJSON } from "./manifest.mjs";
import { assert, TOTAL_PAGES, validateMushafLayout } from "./schemas.mjs";

const MUSHAF_SRC =
  "https://cdn.jsdelivr.net/gh/zonetecde/mushaf-layout@main/mushaf/page-{page}.json";

const LAYOUT_DIR = join(ASSETS_DATA_DIR, "quran", "layout", "madinah-15");

function pad3(n) {
  return String(n).padStart(3, "0");
}

/** Join QPC V2 glyph tokens from a zonetecde line's words array. */
function lineGlyphs(line) {
  if (line.type === "basmala") return line.qpcV2 ?? line.qpcV1 ?? "";
  if (line.type !== "text" || !Array.isArray(line.words)) return line.text ?? "";
  return line.words
    .map((w) => w.qpcV2 ?? w.qpcV1 ?? w.word ?? "")
    .join(" ")
    .trim();
}

/** Lines on every Madani page except the two opening pages (Al-Fatiha, Al-Baqarah 1–5). */
const LINES_PER_PAGE = 15;
/** QCF V2 BSML glyphs for the basmala line (same run every surah opening uses). */
const BASMALA_GLYPHS = "ﭑﭒﭓ";

/**
 * Only the two opening pages are set as a centered block in the printed mushaf;
 * every other text line spans the column. (The old `glyphs.length < 40` guess
 * marked almost every line centered, because a QCF line is ~25 glyph codes.)
 */
function lineAlignment(page) {
  return page <= 2 ? "centered" : "justified";
}

/** `"81:1-81:3"` → `{ surah: 81, ayah: 1 }` (the line's first ayah). */
function firstRef(line) {
  const [surah, ayah] = (line.verseRange ?? "").split("-")[0].split(":").map(Number);
  return { surah, ayah };
}

function surahHeader(surah, surahsByNumber) {
  return { type: "surah_name", surah, text: `سورة ${surahsByNumber.get(surah).nameArabic}` };
}

/**
 * Repairs the source's surah headers so every page keeps the printed 15-line grid
 * and each header names the surah that follows it:
 * - a header closing a page is labelled with the surah it closes (76 says Al-Imran
 *   above An-Nisa) — relabel it with the surah that opens next;
 * - a header that precedes a mid-surah line (207) belongs at the foot of the page;
 * - a page whose surah opens at the top (586 At-Takwir, 590 Al-Buruj) lacks its
 *   header + basmala, and the header of the surah opening on the next page.
 * @param {{ page: number, lines: object[] }[]} layouts all pages, in order
 * @param {Map<number, { nameArabic: string, bismillahPre: boolean }>} surahsByNumber
 */
export function repairSurahHeaders(layouts, surahsByNumber) {
  const firstText = (layout) => layout?.lines.find((line) => line.type === "text");
  const out = layouts.map((layout) => ({ ...layout, lines: [...layout.lines] }));
  out.forEach((layout, index) => {
    const nextPage = out[index + 1];
    const misplaced = [];
    layout.lines = layout.lines.filter((line, lineIndex) => {
      if (line.type !== "surah_name") return true;
      const following =
        layout.lines.slice(lineIndex + 1).find((l) => l.type === "text") ?? firstText(nextPage);
      const ref = following ? firstRef(following) : null;
      if (ref?.ayah === 1) {
        Object.assign(line, surahHeader(ref.surah, surahsByNumber));
        return true;
      }
      misplaced.push(line);
      return false;
    });
    if (layout.page <= 2) return;
    const top = layout.lines[0];
    if (top?.type === "text" && firstRef(top).ayah === 1) {
      const { surah } = firstRef(top);
      const opening = [surahHeader(surah, surahsByNumber)];
      if (surahsByNumber.get(surah).bismillahPre)
        opening.push({ type: "basmala", glyphs: BASMALA_GLYPHS });
      layout.lines.unshift(...opening);
    }
    const last = layout.lines[layout.lines.length - 1];
    const nextOpens = nextPage?.lines[0]?.type === "basmala" && firstText(nextPage);
    if (
      nextOpens &&
      last?.type !== "surah_name" &&
      (misplaced.length || layout.lines.length < LINES_PER_PAGE)
    ) {
      layout.lines.push(surahHeader(firstRef(nextOpens).surah, surahsByNumber));
    }
  });
  return out;
}

/** Map zonetecde page JSON → internal MushafPageLayout. */
function normalizePage(raw) {
  const lines = [];
  for (const line of raw.lines ?? []) {
    if (line.type === "surah-header") {
      lines.push({
        type: "surah_name",
        surah: Number.parseInt(line.surah, 10),
        text: line.text,
      });
    } else if (line.type === "basmala") {
      lines.push({
        type: "basmala",
        glyphs: lineGlyphs(line),
      });
    } else if (line.type === "text") {
      const glyphs = lineGlyphs(line);
      if (!glyphs) continue;
      lines.push({
        type: "text",
        alignment: lineAlignment(raw.page),
        glyphs,
        verseRange: line.verseRange,
      });
    }
  }
  return { page: raw.page, lines };
}

/**
 * Build 604-page mushaf layout JSON files.
 * @param {{
 *   pageStarts: { page: number, surah: number, ayah: number }[],
 *   surahs: { number: number, nameArabic: string, bismillahPre: boolean }[],
 * }} opts
 */
export async function buildMushafLayout({ pageStarts, surahs }) {
  const surahsByNumber = new Map(surahs.map((surah) => [surah.number, surah]));
  console.log("  fetching mushaf layout (604 pages)…");
  const fetched = [];
  const writtenFiles = [];

  for (let page = 1; page <= TOTAL_PAGES; page++) {
    const url = MUSHAF_SRC.replace("{page}", pad3(page));
    let raw;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        raw = await fetchJSON(url);
        break;
      } catch (err) {
        if (attempt === 4) throw err;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
    assert(raw.page === page, `page ${page}: source page mismatch ${raw.page}`);
    fetched.push(normalizePage(raw));
    if (page % 100 === 0) console.log(`    … ${page}/${TOTAL_PAGES} pages`);
    if (page % 10 === 0) await new Promise((r) => setTimeout(r, 50));
  }

  // Header repair looks one page ahead, so it runs once every page is in.
  const layouts = repairSurahHeaders(fetched, surahsByNumber);
  for (const layout of layouts) {
    const path = join(LAYOUT_DIR, `${pad3(layout.page)}.json`);
    await writeCompactJSON(path, layout);
    writtenFiles.push(path);
  }

  const infoPath = join(LAYOUT_DIR, "info.json");
  await writeJSON(infoPath, {
    id: "madinah-15",
    name: "Madani Mushaf (15 lines, Hafs)",
    pageCount: TOTAL_PAGES,
    linesPerPage: 15,
    fontId: "qcf-v2",
    sourceUrl: "https://github.com/zonetecde/mushaf-layout",
  });
  writtenFiles.push(infoPath);

  validateMushafLayout({ layouts, pageStarts });
  console.log("  ✓ validated 604 mushaf layout pages");

  return {
    writtenFiles,
    dataset: await datasetEntry({
      id: "quran-mushaf-layout",
      kind: "quran",
      version: 1,
      absFiles: writtenFiles,
      license: "Open data (check source repository)",
      attribution:
        "Mushaf page layout: zonetecde/mushaf-layout (Madani 15-line Hafs, QPC V2 glyphs). QCF fonts: King Fahd Glorious Qur'an Printing Complex via nuqayah/qpc-fonts.",
      sourceUrl: "https://github.com/zonetecde/mushaf-layout",
      note: "madinah-15-line-hafs",
    }),
  };
}
