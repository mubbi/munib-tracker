// Imla'i (modern spelling) search text — Tanzil "Simple Clean", bundled for ayah
// search only (src/lib/quran-imlaei-search.ts loads it with `import()` the first
// time Qur'an search builds its index; never part of the first-load graph):
//
//   assets/data/quran/imlaei/simple-clean.json   { source, text }
//
// Tanzil's terms (CC BY 3.0): verbatim copies only ("CHANGING IT IS NOT
// ALLOWED"), source credited with a link to tanzil.net, and the copyright block
// kept in every copy. So `text` is the downloaded file byte for byte, notice
// included; the app strips nothing from it on disk (the basmala Tanzil prints
// before each surah's first ayah is dropped only while indexing).
//
// Run alone (network on first run, cached after): node scripts/build-data/index.mjs imlaei

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { fetchText } from "./fetch.mjs";
import { ASSETS_DATA_DIR, datasetEntry, writeCompactJSON } from "./manifest.mjs";
import { validateTanzilText } from "./schemas.mjs";

/** Tanzil's download endpoint: Simple Clean, plain text with surah|ayah numbers, v1.1. */
export const TANZIL_SIMPLE_CLEAN_URL =
  "https://tanzil.net/pub/download/index.php?marks=true&sajdah=true&rub=true&tatweel=true&quranType=simple-clean&outType=txt-2&agree=true";

const OUT = join(ASSETS_DATA_DIR, "quran", "imlaei", "simple-clean.json");

export async function buildQuranImlaei() {
  const meta = JSON.parse(await readFile(join(ASSETS_DATA_DIR, "quran", "meta.json"), "utf8"));
  console.log("  fetching Tanzil Simple Clean…");
  const raw = await fetchText(TANZIL_SIMPLE_CLEAN_URL);
  validateTanzilText(raw, { surahs: meta.surahs, textType: "Simple Clean" });
  console.log("  ✓ validated 6236 ayahs + Tanzil copyright block");

  await writeCompactJSON(OUT, { source: "https://tanzil.net/", text: raw });
  console.log("  wrote assets/data/quran/imlaei/simple-clean.json (verbatim)");

  return [
    await datasetEntry({
      id: "quran-imlaei-search",
      kind: "quran",
      version: 1,
      absFiles: [OUT],
      license: "CC BY 3.0 — verbatim copies only; source credited with a link to tanzil.net",
      attribution:
        "Tanzil Quran Text (Simple Clean, version 1.1), © Tanzil Project — tanzil.net. Stored unchanged with its copyright block; used only to match modern-spelling queries in ayah search.",
      sourceUrl: "https://tanzil.net/",
    }),
  ];
}
