/**
 * Read back the sitemap(s) `generate-seo-files.mjs` wrote to `dist/`.
 *
 * `dist/sitemap.xml` is either a plain `<urlset>` (the normal case) or, past
 * the per-file URL cap, a `<sitemapindex>` whose children live under `dist/`.
 * Consumers (llms.txt generator, SEO audit) should not care which.
 */
import fs from "node:fs";
import path from "node:path";

const LOC_RE = /<loc>([^<]+)<\/loc>/g;

const unescapeXml = (value) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const locs = (xml) => [...xml.matchAll(LOC_RE)].map((m) => unescapeXml(m[1]));

/**
 * Every page URL listed in `dist/sitemap.xml`, following a sitemap index into
 * its child files. Returns an empty set when no sitemap was generated.
 */
export function readSitemapUrls(distDir) {
  const rootFile = path.join(distDir, "sitemap.xml");
  const urls = new Set();
  if (!fs.existsSync(rootFile)) return urls;
  const xml = fs.readFileSync(rootFile, "utf8");
  if (!/<sitemapindex[\s>]/.test(xml)) {
    for (const url of locs(xml)) urls.add(url);
    return urls;
  }
  for (const childUrl of locs(xml)) {
    const childPath = path.join(distDir, new URL(childUrl).pathname.replace(/^\/+/, ""));
    if (!fs.existsSync(childPath)) continue;
    for (const url of locs(fs.readFileSync(childPath, "utf8"))) urls.add(url);
  }
  return urls;
}
