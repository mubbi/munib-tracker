/**
 * The bundled Imla'i search text (Tanzil Simple Clean): stored verbatim with the
 * copyright block Tanzil's terms require, and loaded only through `import()` so
 * it never joins the first-load bundle.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { parseTanzilText } from "@/lib/indopak/imlaei";

const SRC = resolve(__dirname, "..");
const ASSET = "assets/data/quran/imlaei/simple-clean.json";
const asset = require("../../assets/data/quran/imlaei/simple-clean.json") as {
  source: string;
  text: string;
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("bundled Imla'i search text", () => {
  it("keeps Tanzil's file whole: every ayah and the copyright block", () => {
    expect(asset.source).toBe("https://tanzil.net/");
    expect(asset.text).toContain("# PLEASE DO NOT REMOVE OR CHANGE THIS COPYRIGHT BLOCK");
    expect(asset.text).toContain("Tanzil Quran Text (Simple Clean, Version 1.1)");
    expect(asset.text).toContain("CHANGING IT IS NOT ALLOWED");
    expect(asset.text.startsWith("1|1|بسم الله الرحمن الرحيم\n")).toBe(true);
  });

  it("parses to 6236 ayahs, with the basmala left to the surah header", () => {
    const text = parseTanzilText(asset.text);
    expect(text.size).toBe(6236);
    expect(text.get("2:1")).toBe("الم");
    expect(text.get("1:1")).toBe("بسم الله الرحمن الرحيم");
  });

  it("is only ever loaded with import(), never a static import or require", () => {
    const offenders = sourceFiles(SRC).filter((file) => {
      const code = readFileSync(file, "utf8");
      if (!code.includes("imlaei/simple-clean.json")) return false;
      const references = code.match(/[^\n]*imlaei\/simple-clean\.json[^\n]*/g) ?? [];
      return references.some((line) => !/import\(\s*["']@\/assets\/data\/quran\/imlaei/.test(line));
    });
    expect(offenders.map((file) => relative(SRC, file))).toEqual([]);
    expect(readFileSync(join(SRC, "lib/quran-imlaei-search.ts"), "utf8")).toContain(
      `import("@/${ASSET}")`,
    );
  });
});
