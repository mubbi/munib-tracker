# Proof log — Indo-Pak script & Indo-Pak mushaf layouts (NF-1.11)

Draft date: 2026-12-22. Reviewer: AI proof-backed review (D11), **draft — human review pending** (§6). Setup guide: [`../INDOPAK_MUSHAF.md`](../INDOPAK_MUSHAF.md).

The feature contains **no rulings and no scripture typed by hand**. Every Arabic word shown comes from the Quranic Universal Library (QUL) Indo-Pak word-by-word script. Page and line breaks come from QUL's mushaf layout files. Both pass through `apps/app/scripts/build-indopak-pack.mjs`, which converts formats only and changes no word. The pack is hosted by the project and downloaded on first use; it is never bundled.

Scope of this log: the Indo-Pak script (surah reader and page view), the Indo-Pak 13-line (Taj Company and Qudratullah), 15-line (Qudratullah), 16-line (Taj Company) and 9-line (Gaba) layouts, and the two other Madani prints served from the pack, 1405 AH (QPC V1) and color tajweed (QPC V4) (§7, D80).

## 1. Sources and provenance

| Item                                              | Source                                             | Licence label on QUL |
| ------------------------------------------------- | -------------------------------------------------- | -------------------- |
| Text: Indopak Nastaleeq script, word by word      | <https://qul.tarteel.ai/resources/quran-script/59> | Sadaqa-e-Jaria       |
| Font: Indopak Nastaleeq (QuranWBW)                | <https://qul.tarteel.ai/resources/font/242>        | Sadaqa-e-Jaria       |
| Layout: Indopak 13 lines, Taj Company (847 pages) | <https://qul.tarteel.ai/resources/mushaf-layout>   | CC BY 4.0            |
| Layout: Indopak 15 lines, Qudratullah (610 pages) | same list                                          | CC BY 4.0            |
| Layout: Indopak 16 lines, Taj Company (548 pages) | same list                                          | CC BY 4.0            |

QUL downloads need a (free) account, so the owner downloads them and runs the builder locally. **Pending:** record each downloaded file's name, size and sha256 here when the first pack is built, and the GitHub repository + tag it is hosted at.

## 2. Licence terms

Recorded by the research pass on 2026-12-21 from the QUL resource pages (re-verify on the pages before release; the wording below is as captured, not re-fetched for this draft):

> Ayman Siddiqui and R. Siddiqua's terms: use only in free apps with no ads and no paywall, with clear credit. Do not sell, modify or relicense the font files or make derivative fonts. Commercial use, and free apps with paid premium features, need their written permission: quranwbw@gmail.com.

QUL also lists as not allowed: "Changing the Quran text in a way that misrepresents it" and "Removing the credits". Bundling with an app is listed as allowed. The layouts are CC BY 4.0, which on QUL asks for a link to the resource's licence page in the app; CC BY 4.0 on a layout covers only QUL's word-position data, not the text or font.

How the app meets each term:

| Term                                          | Implementation                                                                                                                                                                                                                                             | Status                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Free app, no ads, no paywall, no premium tier | The app has no ads, purchases or premium tier (checked 2026-12-21: no ad, billing or purchase libraries in `apps/app/package.json`; `docs/OPEN_SOURCE.md`). Recorded as a standing condition in `docs/INDOPAK_MUSHAF.md` and in the credit's licence line. | Met today; must be re-checked before any monetization                             |
| Font files not modified, no derivative fonts  | The builder copies the TTF byte for byte (`copyFile`); no subsetting or WOFF conversion. The app registers that file as downloaded (native file URI; web `blob:` of the stored response).                                                                  | Met by construction                                                               |
| Text not altered or misrepresented            | The builder copies each word's text unchanged. It drops nothing from the word list; the ayah-number marker words are kept on mushaf lines and only left out of an ayah's own text (§3).                                                                    | Met by construction; spot-check pending (§6)                                      |
| Clear credit, credits never removed           | `RUNTIME_DATA_CREDITS` entries `quran-indopak-text` and `quran-indopak-layouts` (`packages/shared/src/constants/credits.ts`), shown on About → Credits; the pack's `manifest.json` carries the same credits.                                               | Met                                                                               |
| CC BY 4.0: link to the licence page           | The `quran-indopak-layouts` credit links `https://qul.tarteel.ai/resources/mushaf-layout`.                                                                                                                                                                 | **Pending:** confirm the credit also links the CC BY 4.0 licence page as QUL asks |

## 3. What the app shows, and what it changes at display

| Shown                                                           | Source                                                               | Change at display                                                                                                                                                                       |
| --------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Indo-Pak mushaf page                                            | Layout lines (banner / basmala / word span) + the words of that span | None to the words. Full lines spread their word gaps to end flush on both margins; centered lines stay centered (layout flag `is_centered`).                                            |
| Surah banner on a page                                          | Layout `surah_name` line                                             | Surah names come from the app's bundled surah metadata (`quran-meta`), not from the pack.                                                                                               |
| Basmala line on a page                                          | Layout `basmallah` line                                              | Drawn as the pack's own text of 1:1 (same Indo-Pak orthography).                                                                                                                        |
| Ayah text in the surah reader and page view (Script = Indo-Pak) | The ayah's words in the pack                                         | The ayah-number marker word is left out of the ayah's text, because the reader draws its own end marker (`buildText` in the builder; `indoPakAyahText` in `src/lib/indopak/layout.ts`). |
| Tajweed / word-by-word views                                    | Uthmani datasets                                                     | Not switched: those views stay Uthmani, so no Indo-Pak word is ever paired with an Uthmani word gloss.                                                                                  |
| Last-read page                                                  | Ayah at the top of the Indo-Pak page                                 | Stored as the matching Madani page, so continue / khatm / stats keep one numbering.                                                                                                     |

## 4. What the builder checks

`apps/app/scripts/build-indopak-pack.mjs` refuses to write a pack unless:

- the word list has ids running 1..n with no gaps, every word has text, and it covers exactly **6,236** ayahs;
- each layout has its expected page count and line count, **114** surah banners, page numbers in range, known line types, and word spans that run contiguously from the first word to the last with nothing skipped or repeated;
- every output file is recorded in `manifest.json` with its size and sha256.

## 5. Automated checks in the app

- `apps/app/src/lib/indopak/layout.test.ts` — ayah ranges (across a surah end), line text with markers, ayah text without the marker, page ↔ ayah lookups, page list.
- `apps/app/src/lib/indopak/pack-store.test.ts` — stored files are read before the network; jsDelivr → GitHub raw mirror; failures reported once; a corrupt stored file is dropped; Offline data size / delete.
- `apps/app/src/lib/indopak/pack.test.ts` — manifest v2 only; texts, layouts, faces and the Imla'i text load once, name what a pack lacks, and retry after a failure.
- `apps/app/src/lib/indopak/pack-words.test.ts` — QUL word ids map to the right ayah and word (marker flagged); the word map falls back to ayah tints when QUL's word counts differ from the bundled text; a V1/V4 page becomes the Madani line model.
- `apps/app/src/lib/indopak/glyph-page-fonts.test.ts`, `color-fonts.test.ts`, `offered-layouts.test.ts` — V1 fonts from nuqayah, V4 fonts in the format the device draws, tajweed print offered only where color fonts draw.
- `apps/app/src/components/quran/indopak-page-renderer.test.tsx` — banner, basmala and every word render; tap opens the line's first ayah; highlight; recited-word chip; note tints; waits for the face; fit to the column.
- `apps/app/src/components/quran/pack-page-renderer.test.tsx`, `src/__tests__/quran-mushaf-reader.feature.test.tsx` — Unicode vs glyph prints; screen readers and the ayah sheet get readable (Uthmani) Arabic on V1/V4 pages; unknown prints and pack-less builds redirect.
- `apps/app/src/hooks/use-quran-script.test.ts` — text and face swap only together; Uthmani kept for tajweed / word-by-word.

These run on a synthetic fixture (`buildIndoPakPack()` in `src/test-support/fixtures/quran.ts`), not on the real QUL data.

## 6. Human review — pending

None of the items below has been done yet. Tick each with the date and who checked it.

- [ ] Build the pack from the real QUL downloads; record file hashes and the hosting tag in §1.
- [ ] Compare at least five pages per layout against the printed mushaf (first page, a page with a surah banner + basmala, a page ending mid-ayah, a sajdah page, the last page): same words per line, same line breaks, same centered lines.
- [ ] Spot-check at least 20 ayahs in the surah reader with Script = Indo-Pak against a printed Indo-Pak mushaf (all words present, no marker inside the ayah text, right ayah numbering).
- [ ] Confirm waqf marks, small high letters and ayah markers render (not boxes) on iOS, Android, web and TV, and are not clipped top or bottom.
- [ ] Re-read the QUL licence pages and confirm §2 still matches.
- [ ] Owner sign-off.

## 7. Additional prints (D80) — draft, human review pending

| Item                                         | Source                                                               | Licence                                            |
| -------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------- |
| Layout: Indopak 13 lines, Qudratullah (849)  | <https://qul.tarteel.ai/resources/mushaf-layout>                     | CC BY 4.0                                          |
| Layout: Indopak 9 lines, Gaba (1890)         | same list                                                            | CC BY 4.0                                          |
| Text + font: Digital Khatt Indopak (9 lines) | <https://qul.tarteel.ai/resources/font>, QUL quran-script list       | Font OFL 1.1, text CC BY 4.0                       |
| Layout + glyph codes: Madinah 1405H (V1)     | QUL mushaf-layout and quran-script lists                             | CC BY 4.0 (layout); KFGQPC terms (glyphs)          |
| Page fonts: QCF V1                           | <https://github.com/nuqayah/qpc-fonts> (`mushaf/`), served unchanged | KFGQPC: free use, never modified                   |
| Layout + glyph codes + color page fonts: V4  | QUL mushaf-layout, quran-script and font lists                       | Sadaqa-e-Jaria (glyphs, fonts); CC BY 4.0 (layout) |

What the app shows and changes:

- **Gaba 9 lines** is drawn exactly like the other Indo-Pak prints (word rows from the layout's spans), with the Digital Khatt Indopak face instead of the Nastaleeq one.
- **V1 / V4 pages** draw QUL's glyph codes with that page's font, through the Madani renderer. Glyph codes are private-use characters, so screen readers, the ayah sheet and sharing use the bundled Uthmani text of the same ayah. Surah banners use the bundled surah names; the basmala uses the shared QCF V2 basmala glyphs (`QCF_BASMALA_GLYPHS`).
- **V4 color**: offered only where the device draws COLRv1 (Android 13+, Chromium, Firefox) or OpenType-SVG (iOS, Safari); other devices never see the option.

Human review for these prints (in addition to §6):

- [ ] Compare five pages per print against the printed mushaf, as in §6.
- [ ] Confirm QUL's V1 glyph codes draw the right words with the nuqayah V1 fonts (pages 1, 2, 50, 300, 604).
- [ ] Confirm the V4 colors render (not monochrome, not boxes) on iOS, Android 13+, Chrome, Firefox and Safari.
- [ ] Confirm the Digital Khatt face renders its marks on iOS, Android and web.
