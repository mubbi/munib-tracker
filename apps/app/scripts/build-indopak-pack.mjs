#!/usr/bin/env node
// Qur'an script pack — converts QUL (+ Tanzil) downloads into the hosted files the
// app fetches on demand (never bundled): see docs/INDOPAK_MUSHAF.md (D80).
//
// QUL downloads need a (free) account, so this runs on local copies. Every input
// is named by what it is, and every one below is required (the app offers all prints):
//
//   node scripts/build-indopak-pack.mjs \
//     --text   nastaleeq=~/Downloads/indopak-nastaleeq-wbw.db       (QUL Indopak Nastaleeq, word by word)
//     --text   dk-indopak=~/Downloads/digital-khatt-indopak-wbw.db  (QUL Digital Khatt Indopak, word by word)
//     --text   qpc-v1=~/Downloads/qpc-v1-glyphs-wbw.db              (QUL QPC V1 glyphs, word by word)
//     --text   qpc-v4=~/Downloads/qpc-v4-tajweed-glyphs-wbw.db      (QUL V4 glyphs tajweed, word by word)
//     --layout indopak-13=~/Downloads/indopak-13-taj.db             (one per print; ids in LAYOUTS)
//     --layout indopak-13-qudratullah=… --layout indopak-15=… --layout indopak-16=…
//     --layout indopak-9=… --layout madani-v1=… --layout madani-v4-tajweed=…
//     --font   nastaleeq=~/Downloads/indopak-nastaleeq.ttf
//     --font   dk-indopak=~/Downloads/DigitalKhattIndoPak.otf
//     --v4-fonts colrv1=~/Downloads/qpc-v4-colrv1/                   (604 page fonts, one folder per format)
//     --v4-fonts ot-svg=~/Downloads/qpc-v4-ot-svg/
//     --imlaei ~/Downloads/quran-simple.txt                         (Tanzil "Simple", Text (with aya numbers))
//     --out    ../munib-indopak-pack
//
// QPC V1 page fonts are not packed: the app reads them from nuqayah/qpc-fonts
// (jsDelivr, GitHub raw mirror), like the default V2 fonts.
//
// Output: manifest.json, text-<script>.json, layout-<id>.json, the faces, qpc-v4/<format>/p<n>.ttf,
// imlaei-tanzil-simple.txt. Fonts and the Tanzil file are copied byte for byte.
// Licenses: layouts CC BY 4.0 (QUL). Indopak Nastaleeq text + font, V4 glyph text + fonts:
// "Sadaqa-e-Jaria" — free apps only (no ads, paywall or premium tier), credited, never
// sold or modified. Digital Khatt Indopak: font OFL 1.1, text CC BY 4.0. QPC V1 glyph
// text: KFGQPC Mushaf terms. Imla'i text: Tanzil, CC BY 3.0, verbatim copies only.

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { validateTanzilText } from "./build-data/schemas.mjs";

/** The bundled surah table (`build:data`): ayah counts for the order checks. */
const QURAN_META = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "assets",
  "data",
  "quran",
  "meta.json",
);

export const PACK_VERSION = 2;
export const TOTAL_AYAHS = 6236;
export const MADANI_PAGES = 604;

/** Word texts the layouts index into: `glyph` ones are one glyph code per word, drawn per page. */
export const SCRIPTS = {
  nastaleeq: { glyph: false, font: "indopak-nastaleeq" },
  "dk-indopak": { glyph: false, font: "dk-indopak" },
  "qpc-v1": { glyph: true },
  "qpc-v4": { glyph: true },
};

/** Prints the app offers (QUL resource → script, lines, pages). */
export const LAYOUTS = {
  "indopak-13": {
    script: "nastaleeq",
    lines: 13,
    pages: 847,
    name: "Indo-Pak 13 lines (Taj Company)",
  },
  "indopak-13-qudratullah": {
    script: "nastaleeq",
    lines: 13,
    pages: 849,
    name: "Indo-Pak 13 lines (Qudratullah)",
  },
  "indopak-15": {
    script: "nastaleeq",
    lines: 15,
    pages: 610,
    name: "Indo-Pak 15 lines (Qudratullah)",
  },
  "indopak-16": {
    script: "nastaleeq",
    lines: 16,
    pages: 548,
    name: "Indo-Pak 16 lines (Taj Company)",
  },
  "indopak-9": { script: "dk-indopak", lines: 9, pages: 1890, name: "Indo-Pak 9 lines (Gaba)" },
  "madani-v1": { script: "qpc-v1", lines: 15, pages: MADANI_PAGES, name: "Madinah 1405H (QPC V1)" },
  "madani-v4-tajweed": {
    script: "qpc-v4",
    lines: 15,
    pages: MADANI_PAGES,
    name: "Madinah 1441H, color tajweed (QPC V4)",
  },
};

/** Formats the V4 color page fonts come in; the app picks the one the device draws. */
export const V4_FONT_FORMATS = ["colrv1", "ot-svg"];
const IMLAEI_FILE = "imlaei-tanzil-simple.txt";
/** An ayah-end word is the ayah number (Arabic-Indic / Persian digits, optionally ۝). */
const AYAH_END_RE = /^[\s\u06DD\u0660-\u0669\u06F0-\u06F9]+$/u;

function fail(message) {
  throw new Error(`[indopak-pack] ${message}`);
}

function check(condition, message) {
  if (!condition) fail(message);
}

/**
 * Word rows `{ id, surah, ayah, word, text }` from the QUL word-by-word script:
 * the SQLite download (`words` table), or the JSON download keyed by location
 * (`{ "1:1:1": { id, surah, ayah, word, text } }`) or by verse (`words[]`).
 */
export function readWords(path, readText = (p) => readFile(p, "utf8")) {
  if (extname(path) === ".json") {
    return readText(path).then((raw) => wordsFromJson(JSON.parse(raw)));
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return Promise.resolve(
      db.prepare("select id, surah, ayah, word, text from words order by id").all().map(toWord),
    );
  } finally {
    db.close();
  }
}

function toWord(row) {
  return {
    id: Number(row.id),
    surah: Number(row.surah),
    ayah: Number(row.ayah),
    word: Number(row.word ?? row.position),
    text: String(row.text ?? ""),
  };
}

export function wordsFromJson(data) {
  const entries = Array.isArray(data) ? data : Object.values(data);
  const rows = [];
  for (const entry of entries) {
    if (Array.isArray(entry?.words)) {
      const [surah, ayah] = String(entry.verse_key).split(":").map(Number);
      for (const w of entry.words) {
        const [ws, wa, wn] = String(w.location ?? `${surah}:${ayah}:${w.position}`)
          .split(":")
          .map(Number);
        rows.push({ id: w.id, surah: ws, ayah: wa, word: wn, text: w.text });
      }
    } else if (entry && typeof entry === "object") {
      const [ls, la, lw] = String(entry.location ?? "")
        .split(":")
        .map(Number);
      rows.push({
        id: entry.id,
        surah: entry.surah ?? ls,
        ayah: entry.ayah ?? la,
        word: entry.word ?? entry.position ?? lw,
        text: entry.text,
      });
    }
  }
  rows.sort((a, b) => a.surah - b.surah || a.ayah - b.ayah || a.word - b.word);
  // A download without ids is in reading order — the layouts' global, 1-based ids.
  return rows.map((row, index) => toWord({ ...row, id: row.id ?? index + 1 }));
}

/**
 * `text-<script>.json`: every word's text (or glyph code) by id, and each ayah's
 * word span with its end marker apart. Unicode scripts spell the marker as the ayah
 * number; in a glyph script every ayah's last word is its marker glyph.
 */
export function buildText(words, { glyph = false } = {}) {
  check(words.length > 0, "no words");
  words.forEach((word, index) => {
    check(word.id === index + 1, `word ids must run 1..n without gaps (at ${word.id})`);
    check(word.text.length > 0, `word ${word.id} has no text`);
  });
  const ayahs = [];
  let current;
  for (const word of words) {
    if (!current || current.surah !== word.surah || current.ayah !== word.ayah) {
      current = { surah: word.surah, ayah: word.ayah, first: word.id, last: word.id, marker: 0 };
      ayahs.push(current);
    }
    current.last = word.id;
  }
  for (const ayah of ayahs) {
    const tail = words[ayah.last - 1];
    if (ayah.last > ayah.first && (glyph || AYAH_END_RE.test(tail.text))) {
      ayah.marker = ayah.last;
      ayah.last -= 1;
    }
  }
  check(ayahs.length === TOTAL_AYAHS, `expected ${TOTAL_AYAHS} ayahs, got ${ayahs.length}`);
  // Reading order, every ayah once: 1:1, then the next ayah or the next surah's first.
  ayahs.forEach((ayah, index) => {
    const prev = ayahs[index - 1];
    const next = prev
      ? (ayah.surah === prev.surah && ayah.ayah === prev.ayah + 1) ||
        (ayah.surah === prev.surah + 1 && ayah.ayah === 1)
      : ayah.surah === 1 && ayah.ayah === 1;
    check(next, `ayah ${ayah.surah}:${ayah.ayah} is out of order (word ${ayah.first})`);
  });
  check(ayahs.at(-1)?.surah === 114, "the text does not end with surah 114");
  return {
    version: PACK_VERSION,
    words: words.map((word) => word.text),
    // [surah, ayah, firstWordId, lastWordId, markerWordId | 0]
    ayahs: ayahs.map((a) => [a.surah, a.ayah, a.first, a.last, a.marker]),
  };
}

/** Rows of a QUL mushaf-layout SQLite download. */
export function readLayoutDb(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const info = db.prepare("select * from info").get();
    const rows = db
      .prepare(
        "select page_number, line_number, line_type, is_centered, first_word_id, last_word_id, surah_number from pages order by page_number, line_number",
      )
      .all();
    return {
      linesPerPage: Number(info.lines_per_page),
      pageCount: Number(info.number_of_pages ?? info.n_pages),
      rows,
    };
  } finally {
    db.close();
  }
}

const wordId = (value) => (value === "" || value == null ? 0 : Number(value));

/**
 * `layout-<id>.json`: one array of lines per page.
 * Line: `{ t: "s", s }` surah banner · `{ t: "b" }` basmala ·
 * `{ t: "a", w: [first, last], r: "s:a-s:a", c?: 1 }` text (c = centered in print).
 */
export function buildLayout(id, { linesPerPage, pageCount, rows }, words) {
  const known = LAYOUTS[id];
  check(known, `unknown layout id "${id}" (one of: ${Object.keys(LAYOUTS).join(", ")})`);
  const spec = { id, ...known };
  check(
    linesPerPage === spec.lines,
    `${id}: expected ${spec.lines} lines per page, got ${linesPerPage} (wrong file for this id?)`,
  );
  check(pageCount === spec.pages, `${spec.id}: expected ${spec.pages} pages, got ${pageCount}`);
  const pages = Array.from({ length: pageCount }, () => []);
  let expectedNext = 1;
  let banners = 0;
  for (const row of rows) {
    const page = Number(row.page_number);
    check(page >= 1 && page <= pageCount, `${spec.id}: bad page ${row.page_number}`);
    const lines = pages[page - 1];
    switch (row.line_type) {
      case "surah_name": {
        const surah = Number(row.surah_number);
        check(surah >= 1 && surah <= 114, `${spec.id} p${page}: bad surah ${row.surah_number}`);
        lines.push({ t: "s", s: surah });
        banners += 1;
        break;
      }
      case "basmallah":
        lines.push({ t: "b" });
        break;
      case "ayah": {
        const first = wordId(row.first_word_id);
        const last = wordId(row.last_word_id);
        check(
          first === expectedNext,
          `${spec.id} p${page}: line starts at ${first}, expected ${expectedNext}`,
        );
        check(
          last >= first && last <= words.length,
          `${spec.id} p${page}: bad word span ${first}-${last}`,
        );
        expectedNext = last + 1;
        const a = words[first - 1];
        const b = words[last - 1];
        lines.push({
          t: "a",
          w: [first, last],
          r: `${a.surah}:${a.ayah}-${b.surah}:${b.ayah}`,
          ...(Number(row.is_centered) === 1 ? { c: 1 } : {}),
        });
        break;
      }
      default:
        fail(`${spec.id} p${page}: unknown line type ${row.line_type}`);
    }
  }
  check(
    expectedNext === words.length + 1,
    `${spec.id}: lines end at ${expectedNext - 1} of ${words.length} words`,
  );
  check(banners === 114, `${spec.id}: expected 114 surah banners, got ${banners}`);
  pages.forEach((lines, index) => {
    check(
      lines.length > 0 && lines.length <= linesPerPage,
      `${spec.id} p${index + 1}: ${lines.length} lines`,
    );
  });
  return { id, name: spec.name, script: spec.script, pageCount, linesPerPage, pages };
}

/**
 * Checks a Tanzil `surah|ayah|text` download without changing it: every Hafs ayah
 * in order (against the bundled surah table), the copyright block its terms
 * require, and exactly the "Simple" text type — not Simple Clean / Minimal /
 * Plain, which drop the marks the Imla'i script shows.
 */
export function checkTanzilText(raw, surahs) {
  try {
    validateTanzilText(raw, { surahs, textType: "Simple" });
  } catch (error) {
    fail(`Imla'i text: ${error.message} (download Quran type "Simple", "Text (with aya numbers)")`);
  }
  return TOTAL_AYAHS;
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function writeFileEntry(outDir, name, bytes) {
  await writeFile(join(outDir, name), bytes);
  return { path: name, bytes: bytes.length, sha256: sha256(bytes) };
}

/** `key=value` CLI pairs → Map, refusing unknown keys and repeats. */
export function pairs(values, allowed, flag) {
  const out = new Map();
  for (const raw of values ?? []) {
    const at = raw.indexOf("=");
    check(at > 0, `${flag} takes key=path, got "${raw}"`);
    const key = raw.slice(0, at);
    check(allowed.includes(key), `${flag}: unknown "${key}" (one of: ${allowed.join(", ")})`);
    check(!out.has(key), `${flag} ${key} given twice`);
    out.set(key, resolve(raw.slice(at + 1).replace(/^~(?=\/)/, process.env.HOME ?? "~")));
  }
  return out;
}

/** The 604 page fonts of one V4 format: `…1.ttf` … `…604.ttf` (any prefix, zero padding ok). */
export async function v4PageFonts(dir) {
  const byPage = new Map();
  for (const name of await readdir(dir)) {
    const match = /(\d{1,3})\.(ttf|otf)$/i.exec(name);
    if (!match) continue;
    const page = Number(match[1]);
    check(
      page >= 1 && page <= MADANI_PAGES,
      `${dir}: ${name} is not a page 1–${MADANI_PAGES} font`,
    );
    check(!byPage.has(page), `${dir}: two fonts for page ${page}`);
    byPage.set(page, join(dir, name));
  }
  for (let page = 1; page <= MADANI_PAGES; page += 1) {
    check(byPage.has(page), `${dir}: no font for page ${page}`);
  }
  return byPage;
}

async function copyEntry(outDir, name, from) {
  const bytes = await readFile(from);
  return writeFileEntry(outDir, name, bytes);
}

async function main() {
  const { values } = parseArgs({
    options: {
      text: { type: "string", multiple: true },
      layout: { type: "string", multiple: true },
      font: { type: "string", multiple: true },
      "v4-fonts": { type: "string", multiple: true },
      imlaei: { type: "string" },
      out: { type: "string" },
    },
  });
  check(values.imlaei && values.out && values.layout?.length, "usage: see the header of this file");
  const texts = pairs(values.text, Object.keys(SCRIPTS), "--text");
  const layouts = pairs(values.layout, Object.keys(LAYOUTS), "--layout");
  const fontInputs = pairs(
    values.font,
    Object.keys(SCRIPTS).filter((id) => !SCRIPTS[id].glyph),
    "--font",
  );
  const v4Inputs = pairs(values["v4-fonts"], V4_FONT_FORMATS, "--v4-fonts");

  // The app offers every print as soon as a pack URL is set, so a pack holds all of
  // them, and the tajweed print both color formats (iOS draws OpenType-SVG, Android COLRv1).
  const missing = Object.keys(LAYOUTS).filter((id) => !layouts.has(id));
  check(missing.length === 0, `a pack needs every print: add --layout ${missing.join("=…, ")}=…`);
  const missingV4 = V4_FONT_FORMATS.filter((format) => !v4Inputs.has(format));
  check(missingV4.length === 0, `madani-v4-tajweed needs --v4-fonts ${missingV4.join("=…, ")}=…`);

  // Every print needs its script's words, and a Unicode script its face.
  const scriptsUsed = new Set([...layouts.keys()].map((id) => LAYOUTS[id].script));
  for (const script of scriptsUsed) {
    check(texts.has(script), `--text ${script}=… is needed for ${[...layouts.keys()].join(", ")}`);
    if (!SCRIPTS[script].glyph) check(fontInputs.has(script), `--font ${script}=… is needed`);
  }
  // The Indo-Pak script option (ayah view) always uses the Nastaleeq text + face.
  check(
    texts.has("nastaleeq") && fontInputs.has("nastaleeq"),
    "--text and --font nastaleeq=… are required",
  );
  for (const [script, path] of fontInputs) {
    check(/\.(ttf|otf)$/i.test(path), `--font ${script}: native expo-font needs .ttf or .otf`);
  }

  // 1. Build and check everything in memory: a bad input fails before a byte is written.
  const builtTexts = new Map();
  const wordsByScript = new Map();
  for (const [script, path] of texts) {
    const words = await readWords(path);
    builtTexts.set(script, buildText(words, { glyph: SCRIPTS[script].glyph }));
    wordsByScript.set(script, words);
    console.log(`✓ ${script}: ${words.length} words`);
  }
  const builtLayouts = new Map();
  for (const [id, path] of layouts) {
    const layout = buildLayout(id, readLayoutDb(path), wordsByScript.get(LAYOUTS[id].script));
    builtLayouts.set(id, layout);
    console.log(`✓ ${id}: ${layout.pageCount} pages (${basename(path)})`);
  }
  const v4Fonts = new Map();
  for (const [format, dir] of v4Inputs) v4Fonts.set(format, await v4PageFonts(resolve(dir)));
  const imlaeiBytes = await readFile(resolve(values.imlaei));
  const { surahs } = JSON.parse(await readFile(QURAN_META, "utf8"));
  checkTanzilText(imlaeiBytes.toString("utf8"), surahs);
  console.log("✓ every input checks out");

  // 2. Write. The manifest goes last (an old one is removed first), so a folder cut
  // short by a failed write is never taken for a whole pack.
  const outDir = resolve(values.out);
  await mkdir(outDir, { recursive: true });
  await rm(join(outDir, "manifest.json"), { force: true });
  const files = { texts: {}, fonts: {}, layouts: {}, qpcV4Fonts: {} };

  for (const [script, text] of builtTexts) {
    files.texts[script] = await writeFileEntry(
      outDir,
      `text-${script}.json`,
      Buffer.from(JSON.stringify(text)),
    );
  }
  for (const [id, layout] of builtLayouts) {
    files.layouts[id] = await writeFileEntry(
      outDir,
      `layout-${id}.json`,
      Buffer.from(JSON.stringify(layout)),
    );
  }
  for (const [script, path] of fontInputs) {
    const name = `${SCRIPTS[script].font}${extname(path).toLowerCase()}`;
    files.fonts[script] = await copyEntry(outDir, name, path);
    console.log(`✓ ${script} face copied (${basename(path)})`);
  }
  for (const [format, fonts] of v4Fonts) {
    const folder = `qpc-v4/${format}`;
    await mkdir(join(outDir, folder), { recursive: true });
    let bytes = 0;
    for (const [page, path] of fonts) {
      bytes += (await copyEntry(outDir, `${folder}/p${page}.ttf`, path)).bytes;
    }
    files.qpcV4Fonts[format] = { dir: folder, pageCount: MADANI_PAGES, bytes };
    console.log(`✓ V4 ${format}: ${MADANI_PAGES} page fonts copied`);
  }
  files.imlaei = await writeFileEntry(outDir, IMLAEI_FILE, imlaeiBytes);
  console.log(`✓ Imla'i (Tanzil Simple) copied verbatim`);

  const manifest = {
    version: PACK_VERSION,
    files,
    credits: {
      layouts: "Mushaf layouts, Quranic Universal Library (qul.tarteel.ai) — CC BY 4.0.",
      nastaleeq:
        "Indopak Nastaleeq script and font (QuranWBW), Quranic Universal Library — Sadaqa-e-Jaria: free apps only, credited, never sold or modified.",
      "dk-indopak":
        "Digital Khatt Indopak script (CC BY 4.0) and font (OFL 1.1), Quranic Universal Library.",
      "qpc-v1":
        "QPC V1 glyph text, King Fahd Glorious Qur'an Printing Complex via QUL — KFGQPC Mushaf terms.",
      "qpc-v4":
        "QPC V4 tajweed glyph text and fonts, Quranic Universal Library — Sadaqa-e-Jaria: free apps only, credited, never sold or modified.",
      imlaei:
        "Tanzil Quran Text (Simple), Tanzil Project, tanzil.net — CC BY 3.0; verbatim copy, changing it is not allowed.",
    },
  };
  await writeFile(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`✓ wrote ${outDir}/manifest.json`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message ?? error);
    process.exitCode = 1;
  });
}
