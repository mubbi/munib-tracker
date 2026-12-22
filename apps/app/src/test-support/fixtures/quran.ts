import type {
  Ayah,
  MushafLine,
  MushafPageLayout,
  PackLayout,
  PackLine,
  PackText,
} from "@munib-tracker/shared/types";

import { getSurahMeta } from "@/lib/quran-meta";

/** Shared Qur'an fixtures. Append new builders; never rename existing exports. */

/** One ayah (defaults: Al-Fatihah 1:1 on page 1). */
export function buildAyah(overrides: Partial<Ayah> = {}): Ayah {
  return {
    surah: 1,
    ayah: 1,
    global: 1,
    arabic: "بِسْمِ ٱللَّهِ",
    juz: 1,
    sajda: false,
    hizb: 1,
    page: 1,
    ...overrides,
  };
}

/** A mushaf glyph line holding `verseRange` (e.g. "1:1-1:2"). */
export function buildMushafTextLine(
  overrides: Partial<Extract<MushafLine, { type: "text" }>> = {},
): MushafLine {
  return {
    type: "text",
    alignment: "justified",
    glyphs: "ﱁ ﱂ",
    verseRange: "1:1-1:1",
    ...overrides,
  };
}

/** A mushaf page: a surah banner, a basmala and one text line by default. */
export function buildMushafPageLayout(overrides: Partial<MushafPageLayout> = {}): MushafPageLayout {
  return {
    page: 1,
    lines: [
      { type: "surah_name", surah: 1, text: "سورة الفاتحة" },
      { type: "basmala", glyphs: "﷽" },
      buildMushafTextLine(),
    ],
    ...overrides,
  };
}

/**
 * A two-page Indo-Pak pack: Al-Fatiha on page 1 (one ayah per line) and
 * Al-Baqarah 1–5 on page 2 (banner, basmala, three lines; 2:1–2:2 share one).
 * Every ayah is two words (`w<surah>_<ayah>a`, `…b`) plus its number marker.
 * `id` / `script` relabel it as another print (e.g. `qpc-v1` for the glyph path).
 */
export function buildIndoPakPack({
  id = "indopak-15",
  script = "nastaleeq",
}: Partial<Pick<PackLayout, "id" | "script">> = {}): { text: PackText; layout: PackLayout } {
  const words: string[] = [];
  const ayahs: PackText["ayahs"] = [];
  const span = new Map<string, [number, number]>();
  const refs = [
    ...Array.from({ length: 7 }, (_, i) => [1, i + 1] as const),
    ...Array.from({ length: 5 }, (_, i) => [2, i + 1] as const),
  ];
  for (const [surah, ayah] of refs) {
    const first = words.length + 1;
    words.push(`w${surah}_${ayah}a`, `w${surah}_${ayah}b`, String(ayah));
    ayahs.push([surah, ayah, first, first + 1, first + 2]);
    span.set(`${surah}:${ayah}`, [first, first + 2]);
  }
  const line = (from: string, to = from): PackLine => ({
    t: "a",
    w: [span.get(from)?.[0] ?? 0, span.get(to)?.[1] ?? 0],
    r: `${from}-${to}`,
  });
  return {
    text: { version: 1, words, ayahs },
    layout: {
      id,
      name: "Indo-Pak 15 lines",
      script,
      pageCount: 2,
      linesPerPage: 15,
      pages: [
        [
          { t: "s", s: 1 },
          ...refs.slice(0, 7).map(([s, a]) => ({ ...line(`${s}:${a}`), c: 1 as const })),
        ],
        [{ t: "s", s: 2 }, { t: "b" }, line("2:1", "2:2"), line("2:3"), line("2:4", "2:5")],
      ],
    },
  };
}

/**
 * A Tanzil `surah|ayah|text` file for every Hafs ayah (6236, counts from
 * quran-meta), shaped like the real download: the basmala opens the first ayah of
 * each surah but 1 and 9, and the copyright block follows. Ayah text: `t{s}_{a}`.
 */
export function buildTanzilText({ ayahCount }: { ayahCount?: number } = {}): string {
  const lines: string[] = [];
  for (const surah of getSurahMeta()) {
    for (let ayah = 1; ayah <= surah.ayahCount; ayah += 1) {
      const text = `t${surah.number}_${ayah}`;
      if (surah.number === 1 && ayah === 1) lines.push("1|1|BASMALA");
      else if (ayah === 1 && surah.number !== 9) lines.push(`${surah.number}|1|BASMALA ${text}`);
      else lines.push(`${surah.number}|${ayah}|${text}`);
    }
  }
  const body = ayahCount == null ? lines : lines.slice(0, ayahCount);
  return [
    ...body,
    "",
    "# PLEASE DO NOT REMOVE OR CHANGE THIS COPYRIGHT BLOCK",
    "#  Tanzil Quran Text (Simple, Version 1.1)",
  ].join("\n");
}
