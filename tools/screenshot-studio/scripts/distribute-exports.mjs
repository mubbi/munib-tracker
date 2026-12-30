// Copies exports/ (written by the editor's Export bundle via /api/export)
// into apps/app/store-assets, organized per store console expectations.
//
// Run from repo root:  pnpm distribute:screenshot-exports
// Pipeline: docs/STORE_ASSETS.md
import fs from "node:fs";
import path from "node:path";
// Node strips the types from this file on import (same helper as /api/export).
import { flattenPngAlpha } from "../src/lib/png-rgb.ts";
import { readSpec, repoRoot, studioRoot } from "./paths.mjs";

const spec = readSpec();
const exportsDir = path.join(studioRoot, "exports");
const storeAssets = path.join(repoRoot, spec.storeAssetsRoot);

const SLIDE_NAMES = spec.slideScenes;
const WATCH_NAMES = spec.watch.slideScenes;
const TV_NAMES = spec.tv.slideScenes;

// Multi-screen decks: exports/<platform>/<device>/<WxH>/<locale>/NN-layout.png
//   → store-assets/<dest>/<locale>/<scene>.png (scene from `names`, else original filename).
// Watch / TV / iPhone Duo land in their own folders so they never overwrite the
// native captures in watch-ultra-3/, apple-tv-1080p/, android-tv-1080p/ and
// iphone-duo/ (`pnpm screenshots:duo`).
const PHONE_TARGETS = [
  { src: ["ios", "iphone", "1320x2868"], dest: ["ios", "screenshots", "6.9-inch"] },
  { src: ["ios", "iphone", "1242x2688"], dest: ["ios", "screenshots", "6.5-inch"] },
  { src: ["ios", "iphone", "1206x2622"], dest: ["ios", "screenshots", "6.3-inch"] },
  {
    src: ["ios", "iphone-duo", "2007x2853"],
    dest: ["ios", "screenshots", "iphone-duo-studio", "portrait"],
  },
  {
    src: ["ios", "iphone-duo", "1398x2034"],
    dest: ["ios", "screenshots", "iphone-duo-studio", "portrait-compact"],
  },
  {
    src: ["ios", "iphone-duo", "2853x2007"],
    dest: ["ios", "screenshots", "iphone-duo-studio", "landscape"],
  },
  {
    src: ["ios", "iphone-duo", "2034x1398"],
    dest: ["ios", "screenshots", "iphone-duo-studio", "landscape-compact"],
  },
  { src: ["ios", "ipad", "2064x2752"], dest: ["ios", "screenshots", "13-inch"] },
  {
    src: ["ios", "apple-watch", "422x514"],
    dest: ["ios", "screenshots", "apple-watch", "422x514"],
    names: WATCH_NAMES,
  },
  {
    src: ["ios", "apple-watch", "410x502"],
    dest: ["ios", "screenshots", "apple-watch", "410x502"],
    names: WATCH_NAMES,
  },
  {
    src: ["ios", "apple-tv", "3840x2160"],
    dest: ["ios", "screenshots", "apple-tv", "3840x2160"],
    names: TV_NAMES,
  },
  {
    src: ["ios", "apple-tv", "1920x1080"],
    dest: ["ios", "screenshots", "apple-tv", "1920x1080"],
    names: TV_NAMES,
  },
  { src: ["android", "android", "1080x1920"], dest: ["android", "screenshots", "phone"] },
  {
    src: ["android", "android-7", "1200x1920"],
    dest: ["android", "screenshots", "tablet-7-inch", "portrait"],
  },
  {
    src: ["android", "android-7", "1920x1200"],
    dest: ["android", "screenshots", "tablet-7-inch", "landscape"],
  },
  {
    src: ["android", "android-10", "1600x2560"],
    dest: ["android", "screenshots", "tablet-10-inch", "portrait"],
  },
  {
    src: ["android", "android-10", "2560x1600"],
    dest: ["android", "screenshots", "tablet-10-inch", "landscape"],
  },
  {
    src: ["android", "wear-os", "1024x1024"],
    dest: ["android", "screenshots", "wear-os"],
    names: {},
  },
  {
    src: ["android", "android-tv", "1920x1080"],
    dest: ["android", "screenshots", "android-tv"],
    names: TV_NAMES,
  },
];

// Single-asset slots (one image per locale): exports/<platform>/<device>/<WxH>/<locale>/*.png
//   → store-assets/<dest>/<locale>.png
const SINGLE_TARGETS = [
  // App Store creative assets (CREATIVE_SAFE_AREA in src/lib/constants.ts).
  // Universal 16:9 serves both the header and search results in one upload.
  {
    src: ["ios", "ios-universal", "5244x2950"],
    dest: ["ios", "product-page", "universal", "5244x2950"],
  },
  {
    src: ["ios", "ios-header-wide", "3840x1646"],
    dest: ["ios", "product-page", "header", "3840x1646"],
  },
  {
    src: ["ios", "ios-search-3x2", "3840x2560"],
    dest: ["ios", "product-page", "search-results", "3840x2560"],
  },
  {
    src: ["ios", "ios-search-3x2", "1920x1280"],
    dest: ["ios", "product-page", "search-results", "1920x1280"],
  },
  { src: ["android", "tv-banner", "1280x720"], dest: ["android", "tv-banner"] },
  { src: ["android", "feature-graphic", "1024x500"], dest: ["android", "feature-graphic"] },
];

// Amazon Appstore graphics: logo-only / artwork-only, so every locale exports the
// same image — one file each, taken from the `en` export.
//   exports/android/<device>/<WxH>/en/*.png → store-assets/amazon/<dest>
const AMAZON_GRAPHICS = [
  { src: ["amazon-promo", "1024x500"], dest: ["tablet", "promo-1024x500.png"] },
  { src: ["firetv-icon", "1280x720"], dest: ["fire-tv", "app-icon-1280x720.png"] },
  { src: ["firetv-background", "1920x1080"], dest: ["fire-tv", "background-1920x1080.png"] },
  {
    src: ["firetv-featured-bg", "1920x720"],
    dest: ["fire-tv", "featured-background-1920x720.png"],
  },
  { src: ["firetv-featured-logo", "640x260"], dest: ["fire-tv", "featured-logo-640x260.png"] },
];

const platformFilter = (process.env.EXPORT_PLATFORMS || "all")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const wantPlatform = (p) =>
  platformFilter.includes("all") || platformFilter.length === 0 || platformFilter.includes(p);

let copied = 0;
const missing = [];

function copyLocaleSets(srcParts, destParts, names = SLIDE_NAMES) {
  const srcRoot = path.join(exportsDir, ...srcParts);
  if (!fs.existsSync(srcRoot)) {
    missing.push(srcParts.join("/"));
    return;
  }
  for (const locale of fs.readdirSync(srcRoot)) {
    const srcLocale = path.join(srcRoot, locale);
    if (!fs.statSync(srcLocale).isDirectory()) continue;
    const destLocale = path.join(storeAssets, ...destParts, locale);
    fs.mkdirSync(destLocale, { recursive: true });
    for (const file of fs.readdirSync(srcLocale)) {
      if (!file.endsWith(".png")) continue;
      const prefix = file.slice(0, 2);
      const name = names[prefix] ? `${names[prefix]}.png` : file;
      fs.copyFileSync(path.join(srcLocale, file), path.join(destLocale, name));
      copied += 1;
    }
  }
}

function copySingleAssets(srcParts, destParts) {
  const srcRoot = path.join(exportsDir, ...srcParts);
  if (!fs.existsSync(srcRoot)) {
    missing.push(srcParts.join("/"));
    return;
  }
  const destDir = path.join(storeAssets, ...destParts);
  fs.mkdirSync(destDir, { recursive: true });
  for (const locale of fs.readdirSync(srcRoot)) {
    const srcLocale = path.join(srcRoot, locale);
    if (!fs.statSync(srcLocale).isDirectory()) continue;
    // Newest export wins, so a stale PNG from an older layout never ships.
    const png = fs
      .readdirSync(srcLocale)
      .filter((f) => f.endsWith(".png"))
      .sort(
        (a, b) =>
          fs.statSync(path.join(srcLocale, b)).mtimeMs -
          fs.statSync(path.join(srcLocale, a)).mtimeMs,
      )[0];
    if (!png) continue;
    fs.copyFileSync(path.join(srcLocale, png), path.join(destDir, `${locale}.png`));
    copied += 1;
  }
}

for (const t of PHONE_TARGETS) {
  if (wantPlatform(t.src[0])) copyLocaleSets(t.src, t.dest, t.names);
}
for (const t of SINGLE_TARGETS) {
  if (wantPlatform(t.src[0])) copySingleAssets(t.src, t.dest);
}

if (wantPlatform("android") || wantPlatform("amazon")) distributeAmazon();

/** Newest PNG in a folder (a stale export from an older layout never ships). */
function newestPng(dir) {
  if (!fs.existsSync(dir)) return null;
  const png = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".png"))
    .sort(
      (a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs,
    )[0];
  return png ? path.join(dir, png) : null;
}

/** Copy a screenshot as an opaque 24-bit PNG (adb screencaps carry an alpha channel). */
function copyOpaque(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, flattenPngAlpha(fs.readFileSync(src)));
  copied += 1;
}

/**
 * Amazon Appstore listing → store-assets/amazon/{tablet,fire-tv}/ (spec.json → amazon).
 * Graphics come from the studio's Amazon decks; screenshots are the raw native
 * captures, because Amazon asks for the app itself on the right device type.
 */
function distributeAmazon() {
  const amazon = path.join(storeAssets, "amazon");
  for (const g of AMAZON_GRAPHICS) {
    const src = newestPng(path.join(exportsDir, "android", ...g.src, "en"));
    if (!src) {
      missing.push(`android/${g.src.join("/")}`);
      continue;
    }
    const dest = path.join(amazon, ...g.dest);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    copied += 1;
  }

  const { locales, tabletScenes, tabletTheme } = spec.amazon;
  for (const locale of locales) {
    // Fire TV: the 1920×1080 Leanback captures (`RUN_CAPTURE=1 pnpm screenshots:android-tv`).
    const tvSrc = path.join(storeAssets, "android", "screenshots", "android-tv-1080p", locale);
    if (fs.existsSync(tvSrc)) {
      for (const file of fs.readdirSync(tvSrc).filter((f) => f.endsWith(".png"))) {
        copyOpaque(
          path.join(tvSrc, file),
          path.join(amazon, "fire-tv", "screenshots", locale, file),
        );
      }
    } else {
      missing.push(`amazon fire-tv screenshots (${locale}): android-tv-1080p/${locale}`);
    }

    // Fire TV marketing set (optional alternative to the raw screenshots): the
    // studio's Android TV deck exported for this locale (EXPORT_LOCALES=en,fr).
    const tvStudio = path.join(exportsDir, "android", "android-tv", "1920x1080", locale);
    if (fs.existsSync(tvStudio)) {
      for (const file of fs.readdirSync(tvStudio).filter((f) => f.endsWith(".png"))) {
        const name = TV_NAMES[file.slice(0, 2)] ? `${TV_NAMES[file.slice(0, 2)]}.png` : file;
        copyOpaque(
          path.join(tvStudio, file),
          path.join(amazon, "fire-tv", "screenshots-studio", locale, name),
        );
      }
    } else {
      missing.push(
        `amazon fire-tv studio screenshots (${locale}): android/android-tv/1920x1080/${locale}`,
      );
    }

    // Fire tablet marketing set: the 10" landscape deck (native tablet captures)
    // exported for this locale (EXPORT_LOCALES=en,fr EXPORT_ORIENTATIONS=landscape).
    const tabStudio = path.join(exportsDir, "android", "android-10", "2560x1600", locale);
    if (fs.existsSync(tabStudio)) {
      for (const file of fs.readdirSync(tabStudio).filter((f) => f.endsWith(".png"))) {
        const scene = SLIDE_NAMES[file.slice(0, 2)];
        copyOpaque(
          path.join(tabStudio, file),
          path.join(amazon, "tablet", "screenshots-studio", locale, scene ? `${scene}.png` : file),
        );
      }
    } else {
      missing.push(
        `amazon tablet studio screenshots (${locale}): android/android-10/2560x1600/${locale}`,
      );
    }

    // Fire tablet: native 2560×1600 tablet captures, in listing order.
    const tabSrc = path.join(storeAssets, "captures-native", "android-tablet", locale, tabletTheme);
    tabletScenes.forEach((scene, i) => {
      const src = path.join(tabSrc, `${scene}.png`);
      if (!fs.existsSync(src)) {
        missing.push(
          `amazon tablet screenshot (${locale}): android-tablet/${locale}/${tabletTheme}/${scene}.png`,
        );
        return;
      }
      const name = `${String(i + 1).padStart(2, "0")}-${scene}.png`;
      copyOpaque(src, path.join(amazon, "tablet", "screenshots", locale, name));
    });
  }
}

console.log(`Copied ${copied} files into ${storeAssets}`);
if (missing.length) console.log(`Missing export sets (not yet exported?): ${missing.join(", ")}`);
