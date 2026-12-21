# Qur'an script pack: Indo-Pak & Imla'i scripts, extra mushaf prints

The Qur'an reader ships with the Uthmani script and the **Madani 15-line** mushaf (QPC V2). Everything else comes from one **script pack**. We build it from QUL and Tanzil downloads and host it ourselves, and the app downloads it the first time someone picks an option that needs it (D80).

| Option                                       | Where                                       | From the pack                                        |
| -------------------------------------------- | ------------------------------------------- | ---------------------------------------------------- |
| Script: Indo-Pak                             | Settings › Qur'an › Script                  | Nastaleeq text + face                                |
| Script: Imla'i                               | Settings › Qur'an › Script                  | Tanzil "Simple" text (verbatim)                      |
| Mushaf: Indo-Pak 13 lines (Taj, Qudratullah) | Settings › Qur'an › Mushaf layout           | layout + Nastaleeq text + face                       |
| Mushaf: Indo-Pak 15 and 16 lines             | same                                        | layout + Nastaleeq text + face                       |
| Mushaf: Indo-Pak 9 lines (Gaba)              | same                                        | layout + Digital Khatt Indopak text + face           |
| Mushaf: Madani 1405 AH (V1)                  | same                                        | layout + V1 glyph codes (page fonts: nuqayah, below) |
| Mushaf: Madani tajweed (V4)                  | same, only on devices that draw color fonts | layout + V4 glyph codes + 604 color page fonts       |

Ayah search matches modern spelling through Tanzil **Simple Clean**. That text is bundled in the app (`assets/data/quran/imlaei/simple-clean.json`, built by `build:data`) and needs no pack.

**Why a hosted pack:**

- **No public URL.** QUL hands its files out only after a free sign-in, as SQLite and zip downloads, so the app has nothing it can read directly.
- **Size.** The data is tens of MB, too much to bundle in the app.
- **Terms.** Part of it is licensed for free apps only (see below).

So we convert the downloads once, host the result, and point the app at it with `EXPO_PUBLIC_INDOPAK_PACK_URL`. When the variable is unset, the app offers only Uthmani and Madani 15.

## Terms we must keep

| Data                                          | Terms                                                                                              |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Indopak Nastaleeq text + font (QuranWBW)      | **Sadaqa-e-Jaria**                                                                                 |
| QPC V4 tajweed glyph codes + color page fonts | **Sadaqa-e-Jaria**                                                                                 |
| QPC V1 page fonts and glyph codes (KFGQPC)    | KFGQPC font terms: free use, **never modified**                                                    |
| Digital Khatt Indopak                         | Font: SIL OFL 1.1. Text: CC BY 4.0                                                                 |
| All mushaf layouts (QUL)                      | CC BY 4.0                                                                                          |
| Tanzil Simple / Simple Clean                  | CC BY 3.0, **verbatim copies only**, copyright block kept in the file, credit + link to tanzil.net |

**Sadaqa-e-Jaria** (the rights holders' terms, quoted on QUL):

- Use only in **free apps with no ads, no paywall and no paid premium features**, with clear credit.
- Never sell, modify or relicense the files.
- Never make derivative fonts: no subsetting, no WOFF conversion. The builder copies every font byte for byte.
- Never alter the text.
- Commercial use or a premium tier needs QuranWBW's written permission (quranwbw@gmail.com).

The app meets these terms today. **If it ever adds ads or paid features**, either get that permission or drop the Sadaqa-e-Jaria prints:

1. Remove them from `LAYOUTS` in the builder and from `MUSHAF_LAYOUT_IDS`.
2. Rebuild the pack.

To turn every pack option off at once, unset the env var.

**Tanzil:** the builder copies the Simple file unchanged, copyright block included. At display time the app only hides the basmala that Tanzil prints before each surah's first ayah, because the reader shows it in the surah header.

**Credits** live in `packages/shared/src/constants/credits.ts` and appear on the app's credits screen. The pack's `manifest.json` repeats them.

- Runtime entries: `quran-indopak-text`, `quran-imlaei-text`, `quran-indopak-layouts`, `quran-digital-khatt-indopak`, `quran-qpc-v1`, `quran-qpc-v4-tajweed`.
- Bundled entry: `quran-imlaei-search`.

## 1. Download the sources

Sign in at <https://qul.tarteel.ai> (free account). Put everything in one folder, e.g. `~/quran-pack-src/`. The names below are suggestions; the builder takes whatever paths you pass.

**Word-by-word scripts** (Resources › Quran script; pick the **word by word** SQLite download):

| Save as             | QUL resource                                                           |
| ------------------- | ---------------------------------------------------------------------- |
| `nastaleeq-wbw.db`  | Indopak Nastaleeq (<https://qul.tarteel.ai/resources/quran-script/59>) |
| `dk-indopak-wbw.db` | Digital Khatt Indopak                                                  |
| `qpc-v1-wbw.db`     | QPC V1 glyphs                                                          |
| `qpc-v4-wbw.db`     | QPC V4 glyphs, tajweed                                                 |

**Mushaf layouts** (<https://qul.tarteel.ai/resources/mushaf-layout>, SQLite). The builder checks lines per page and page count, so it rejects a wrong file instead of shipping it.

| Save as            | Layout                         | Lines | Pages |
| ------------------ | ------------------------------ | ----- | ----- |
| `l-indopak-13.db`  | Indo-Pak 13 lines, Taj Company | 13    | 847   |
| `l-indopak-13q.db` | Indo-Pak 13 lines, Qudratullah | 13    | 849   |
| `l-indopak-15.db`  | Indo-Pak 15 lines, Qudratullah | 15    | 610   |
| `l-indopak-16.db`  | Indo-Pak 16 lines, Taj Company | 16    | 548   |
| `l-indopak-9.db`   | Indo-Pak 9 lines, Gaba         | 9     | 1890  |
| `l-madani-v1.db`   | Madinah 1405H, QPC V1          | 15    | 604   |
| `l-madani-v4.db`   | Madinah 1441H, QPC V4 tajweed  | 15    | 604   |

**Fonts** (<https://qul.tarteel.ai/resources/font>):

| Save as                    | Font                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `indopak-nastaleeq.ttf`    | Indopak Nastaleeq (QuranWBW): <https://qul.tarteel.ai/resources/font/242>              |
| `dk-indopak.otf` (or .ttf) | Digital Khatt Indopak                                                                  |
| `v4-colrv1/`               | QPC V4 tajweed page fonts, **COLRv1** build: unzip the 604 page fonts into this folder |
| `v4-ot-svg/`               | QPC V4 tajweed page fonts, **OpenType-SVG** build: same, in its own folder             |

About the V4 page fonts:

- **File names** only need the page number at the end: `p1.ttf`, `QCF4_P001.ttf` and `604.ttf` all work.
- **Count:** the builder requires all 604 in each folder.
- **Both formats are needed.** iOS and Safari draw only OpenType-SVG color glyphs; Android 13+, Chromium and Firefox draw COLRv1.

You don't download the **V1 page fonts**. The app reads them unchanged from [nuqayah/qpc-fonts](https://github.com/nuqayah/qpc-fonts) (`mushaf/QCF_P001.TTF` …), the same repo the default V2 fonts come from.

**Tanzil Simple** (<https://tanzil.net/download>):

1. Choose Quran type **Simple** and output **Text (with aya numbers)**, keeping the default options.
2. Save it as `quran-simple.txt`, and don't edit it.

## 2. Build

From the repo root, with Node 24 or later (it ships `node:sqlite`):

```bash
SRC=~/quran-pack-src
pnpm --filter app build:indopak-pack \
  --text nastaleeq=$SRC/nastaleeq-wbw.db \
  --text dk-indopak=$SRC/dk-indopak-wbw.db \
  --text qpc-v1=$SRC/qpc-v1-wbw.db \
  --text qpc-v4=$SRC/qpc-v4-wbw.db \
  --layout indopak-13=$SRC/l-indopak-13.db \
  --layout indopak-13-qudratullah=$SRC/l-indopak-13q.db \
  --layout indopak-15=$SRC/l-indopak-15.db \
  --layout indopak-16=$SRC/l-indopak-16.db \
  --layout indopak-9=$SRC/l-indopak-9.db \
  --layout madani-v1=$SRC/l-madani-v1.db \
  --layout madani-v4-tajweed=$SRC/l-madani-v4.db \
  --font nastaleeq=$SRC/indopak-nastaleeq.ttf \
  --font dk-indopak=$SRC/dk-indopak.otf \
  --v4-fonts colrv1=$SRC/v4-colrv1 \
  --v4-fonts ot-svg=$SRC/v4-ot-svg \
  --imlaei $SRC/quran-simple.txt \
  --out ~/munib-quran-pack
```

Every input is required. The app offers every print as soon as a pack URL is set, so a partial pack would show options that can't open. The builder writes nothing unless all of these hold:

- each text has all **6,236** ayahs in reading order, with contiguous word ids;
- each layout matches its id's lines per page and page count, has 114 surah banners, and has contiguous word spans;
- each V4 folder has all 604 page fonts (and no font for a page outside 1–604);
- the Tanzil file is the **Simple** type (not Simple Clean / Minimal / Plain), has every ayah in order, and keeps its copyright block.

It checks every input before writing, and writes `manifest.json` last (removing an old one first), so a failed build never leaves a folder that passes for a pack.

The builder only reorganizes the data. Arabic words pass through unchanged, and fonts and the Tanzil file are copied byte for byte.

The output goes to `~/munib-quran-pack/`:

| File                                               | Contents                                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `manifest.json`                                    | Pack version (2), every file with its size and SHA-256, credits                                    |
| `text-<script>.json`                               | Words in global id order, plus per ayah `[surah, ayah, first, last, marker]`                       |
| `layout-<id>.json`                                 | Per page, its lines: surah banner, basmala, or a word span with its ayah range (`c: 1` = centered) |
| `indopak-nastaleeq.ttf`, `dk-indopak.otf`          | The two faces                                                                                      |
| `qpc-v4/colrv1/p<n>.ttf`, `qpc-v4/ot-svg/p<n>.ttf` | The tajweed page fonts                                                                             |
| `imlaei-tanzil-simple.txt`                         | The Tanzil download, byte for byte                                                                 |

Before hosting, check the size with `du -sh ~/munib-quran-pack` (jsDelivr's limits are in the next section).

## 3. Host

Use a **separate public GitHub repository**, not this one:

- **Licences.** This repo is PolyForm Noncommercial. The pack's files keep their own terms, and a separate repo with its own LICENSE / NOTICE states them plainly.
- **Size.** jsDelivr's README states it doesn't serve GitHub packages over **50 MB** or single files over **20 MB**, and this repo is far larger.
- **Releases.** The app pins files per tag, so the pack gets its own release history.

Steps:

1. Create a public repo, e.g. `<owner>/munib-quran-pack`.
2. Copy the build output to the repo root, and add two files:
   - `README.md`: what the pack is, the source tables from step 1 with links, and the terms table above.
   - `NOTICE`: the Sadaqa-e-Jaria conditions, the KFGQPC no-modification condition, OFL 1.1 for Digital Khatt, CC BY 4.0 for the layouts, and Tanzil's CC BY 3.0 terms. Tanzil's copyright block is already inside `imlaei-tanzil-simple.txt`.
3. Commit, push and tag: `git tag v1 && git push origin v1`. **Never move or reuse a tag**: the app caches files per pack URL and assumes they never change.
4. Check that jsDelivr serves the pack: open `https://cdn.jsdelivr.net/gh/<owner>/munib-quran-pack@v1/manifest.json` in a browser.
5. Set the URL (no trailing slash needed):

   ```bash
   EXPO_PUBLIC_INDOPAK_PACK_URL=https://cdn.jsdelivr.net/gh/<owner>/munib-quran-pack@v1
   ```

   Set it in three places:
   - `apps/app/.env`, for local builds;
   - the EAS environment, for store builds;
   - the Vercel project env, for the app's web build.

   Then rebuild: `EXPO_PUBLIC_*` values are baked in at build time.

Use the jsDelivr `gh/` form, so the app automatically retries any failed file on `raw.githubusercontent.com` (`staticJsonMirrorUrls`).

**If the pack is over 50 MB** (likely, with 2 × 604 color page fonts), jsDelivr refuses it and every file loads from GitHub raw instead. The pack still works, just without the CDN. Measure first. If the CDN matters, split the tajweed fonts into their own repo; that needs a small app change, making the manifest's V4 `dir` an absolute URL.

**Updating the pack:**

1. Rebuild and commit.
2. Tag `v2`.
3. Change the env var.
4. Ship a build.

Each pack URL gets its own folder on the device; clear the old one from Settings › Offline data.

## 4. Check on devices

Tests cover the data path. These need eyes on real devices:

- **Indo-Pak prints (13, 15, 16, 9):**
  - lines end flush on both margins;
  - no glyphs are clipped at line tops (Android `includeFontPadding`);
  - the Digital Khatt face renders on iOS, Android and web.
- **Madani 1405 AH (V1):**
  - QUL's V1 glyph codes match the nuqayah V1 fonts; check pages 1, 2, 50, 300 and 604;
  - basmala and surah banners line up.
- **Madani tajweed (V4):**
  - colors show on iOS (OpenType-SVG), Android 13+ (COLRv1), Chrome and Firefox (COLRv1) and Safari (OpenType-SVG);
  - the print is not offered on Android 12 or lower;
  - references: [caniuse COLRv1](https://caniuse.com/colrv1), [WebKit COLRv1 bug](https://bugs.webkit.org/show_bug.cgi?id=233496), [Firefox COLRv1](https://bugzilla.mozilla.org/show_bug.cgi?id=1740525), [Chrome COLRv1 fonts](https://developer.chrome.com/blog/colrv1-fonts).
- **Every print:**
  - recitation follow highlights the right word;
  - note colors tint the right ayahs;
  - the ayah sheet opened from a V1/V4 page shows readable (Uthmani) Arabic.
- **Offline:**
  - a page opened once still opens in airplane mode;
  - Settings › Offline data shows the pack's size and can delete it.

## How the app uses it

**Config and storage** (`apps/app/src/lib/indopak/`):

- `config.ts`: the env var, and the face family for each Unicode script.
- `pack-store.ts`: native files under `<documents>/munib-indopak/<pack key>/`; on web, the Cache Storage bucket `munib-indopak-v1`. Native downloads land as `<file>.part` and are moved in place, one download per file at a time. A stored file that fails to parse (or a font the loader rejects) is dropped, so a retry downloads it again. Also the stored size and delete, used by Settings › Offline data.
- `pack.ts`: the manifest (v2 only), the text, layout and Imla'i loaders, and face registration.
- `glyph-page-fonts.ts`: V1 page fonts from nuqayah, and V4 page fonts from the pack in the format the device draws (`color-fonts.ts`). It keeps the last 8 registered.
- `pack-words.ts`: word maps for recitation follow and note tints. It also turns a V1/V4 page into the same line model the Madani renderer draws.
- `offered-layouts.ts`: which prints this build and device can open.

**Hooks:**

- `useIndoPakPack(layout)`: TanStack Query; fetched once, then read from the device.
- `useImlaeiText()`.
- `useQuranScript()`: swaps the Arabic text and face together, once both are ready.
- `useGlyphPageFont()`.

**Script** (Settings › Qur'an › Script, `quran.arabicScript`) applies to the surah reader and the page view. Tajweed and word-by-word stay Uthmani, because those datasets are Uthmani.

**Mushaf** (Settings › Qur'an › Mushaf layout, `quran.mushafLayout`):

- **Hand-over.** When the mushaf view is on and a pack print is chosen, `/quran/page/[page]` hands over to `/quran/mushaf/[layout]/[page]`, which draws with `PackPageRenderer`: word rows for the Unicode prints, the Madani glyph renderer for V1/V4.
- **Opening at an ayah.** Pass `auto` as the page, plus `surah`/`ayah`.
- **Last read** is stored as the equivalent Madani page, so continue, khatm and stats keep working.
- **Unsupported prints.** A stored print the device can't open (e.g. V4 synced to an older Android) reads as Madani 15.

**Fit:** each page is measured once and sized from its widest line. Full lines spread their word gaps to end flush on both margins.

**Failures** are reported as OSS content kind `indopak_mushaf` (`report-oss-content-download-failure.ts`). Connectivity errors stay out of Sentry, and the reader offers a retry.
