/** Indo-Pak printed mushafs (QUL layouts) — Unicode Indo-Pak text, drawn in a Nastaleeq face. */
export type IndoPakLayoutId =
  "indopak-13" | "indopak-13-qudratullah" | "indopak-15" | "indopak-16" | "indopak-9";

/**
 * Other Madinah prints, drawn like the default one (one glyph font per page):
 * the 1405H print (QPC V1) and the 1441H colour-tajweed print (QPC V4).
 */
export type MadaniPrintId = "madani-v1" | "madani-v4-tajweed";

/** A print served from the hosted script pack (D80), not bundled. */
export type PackLayoutId = IndoPakLayoutId | MadaniPrintId;

/** Printed mushaf whose page and line breaks the Mushaf reader follows. */
export type MushafLayoutId = "madani-15" | PackLayoutId;

/**
 * The script a pack layout's words are written in:
 * - `nastaleeq` / `dk-indopak`: Unicode Indo-Pak text (Indopak Nastaleeq / Digital Khatt Indopak face);
 * - `qpc-v1` / `qpc-v4`: one glyph code per word, drawn with that page's font.
 */
export type PackScriptId = "nastaleeq" | "dk-indopak" | "qpc-v1" | "qpc-v4";

/**
 * One line of a pack page: a surah banner (`s` = surah), a basmala, or a text
 * line — global word ids `w` (QUL numbering, ayah-number markers included), its
 * ayah range `r` (`"2:6-2:7"`), and `c` when the print centers it.
 */
export type PackLine =
  { t: "s"; s: number } | { t: "b" } | { t: "a"; w: [number, number]; r: string; c?: 1 };

export interface PackLayout {
  id: PackLayoutId;
  name: string;
  /** Which of the pack's word texts (and faces) the lines index into. */
  script: PackScriptId;
  pageCount: number;
  linesPerPage: number;
  /** Page n is `pages[n - 1]`. */
  pages: PackLine[][];
}

/** A pack word text: word texts (or glyph codes) by id − 1, and each ayah's word span. */
export interface PackText {
  version: number;
  words: string[];
  /** `[surah, ayah, firstWordId, lastWordId, markerWordId | 0]` in reading order. */
  ayahs: Array<[number, number, number, number, number]>;
}

/** Line types for a single Madani mushaf page (15-line Hafs layout). */
export type MushafLine =
  | { type: "surah_name"; surah: number; text: string }
  | { type: "basmala"; glyphs: string }
  | {
      type: "text";
      alignment: "centered" | "justified";
      glyphs: string;
      verseRange?: string;
    };

export interface MushafPageLayout {
  page: number;
  lines: MushafLine[];
}

export interface MushafLayoutInfo {
  id: string;
  name: string;
  pageCount: number;
  linesPerPage: number;
  fontId: string;
  sourceUrl: string;
}
