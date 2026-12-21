# Proof log — Imla'i script (Tanzil Simple)

Draft date: 2026-12-22. Reviewer: AI proof-backed review (D11), **draft — human review pending** (§6). Setup guide: [`../INDOPAK_MUSHAF.md`](../INDOPAK_MUSHAF.md).

Settings › Qur'an › Script › Imla'i shows the Qur'an in modern Arabic spelling in the surah reader and the page view. The text is the Tanzil Project's "Simple" text, hosted **unchanged** in the project's script pack and downloaded on first use. The feature contains **no rulings and no scripture typed by hand**.

## 1. Source and provenance

| Item           | Value                                                                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dataset        | Tanzil Quran Text (Simple, Version 1.1), © 2007-2026 Tanzil Project                                                                                      |
| Download       | <https://tanzil.net/download> — type "Simple", format "Text (with aya numbers)" (`surah\|ayah\|text` per line, copyright block at the end)               |
| Reference copy | Downloaded 2026-12-21 by the research pass: 1,353,702 bytes, 6,236 ayah lines, sha256 `b3638f5cf03e2b05e4000efc0e4b656aafb3cf6ed28f8770b6497c5b43c46089` |
| Shipped as     | `imlaei-tanzil-simple.txt` in the hosted pack, copied byte for byte by `apps/app/scripts/build-indopak-pack.mjs`                                         |

**Pending:** when the first pack is built, record the hash of the file actually hosted and confirm it matches a fresh Tanzil download (or record the new version if Tanzil has updated it).

## 2. Licence terms (quoted from the file's copyright block)

> Tanzil Quran Text (Simple, Version 1.1) · Copyright (C) 2007-2026 Tanzil Project · License: Creative Commons Attribution 3.0
>
> - Permission is granted to copy and distribute verbatim copies of this text, but CHANGING IT IS NOT ALLOWED.
> - This Quran text can be used in any website or application, provided that its source (Tanzil Project) is clearly indicated, and a link is made to tanzil.net to enable users to keep track of changes.
> - This copyright notice shall be included in all verbatim copies of the text, and shall be reproduced appropriately in all files derived from or containing substantial portion of this text.

How the app meets each term:

| Term                                  | Implementation                                                                                                                                                                                    | Status              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Verbatim copies only                  | The builder checks the file (6,236 ayahs from 1:1 to 114:6, the copyright block present, the "Simple" type) and copies it unchanged. The app parses it in memory and never writes a changed copy. | Met by construction |
| Source indicated + link to tanzil.net | `RUNTIME_DATA_CREDITS` entry `quran-imlaei-text` (About → Credits) names the Tanzil Project and links `https://tanzil.net/`.                                                                      | Met                 |
| Notice reproduced                     | The hosted file keeps its copyright block. The full block is shown on About → Credits (`TANZIL_SIMPLE_NOTICE` in `packages/shared/src/constants/credits.ts`).                                     | Met                 |

## 3. What the app changes at display

| Change                                                                                                            | Why                                                                                                                                                                                                                                               | Where                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The basmala that Tanzil prints at the start of the first ayah of every surah except 1 and 9 is left off that ayah | The reader draws the basmala in the surah header, as it does for the bundled Uthmani text, so it would otherwise appear twice. Al-Fatiha 1:1 (the basmala itself) and At-Tawbah 9:1 are untouched; a basmala inside an ayah (27:30) is untouched. | `parseTanzilText` in `apps/app/src/lib/indopak/imlaei.ts` (display only; the stored file is unchanged) |
| Drawn in the app's own Arabic face                                                                                | Imla'i needs no special face.                                                                                                                                                                                                                     | `useQuranScript` (`apps/app/src/hooks/use-quran-script.ts`)                                            |
| Tajweed / word-by-word views stay Uthmani                                                                         | Those datasets are Uthmani; mixing spellings would misalign words.                                                                                                                                                                                | Same hook                                                                                              |

Checked once on 2026-12-21 against the reference copy (a throwaway test, not kept): 6,236 ayahs parsed; the basmala removed from all 112 surahs that carry it; 2:1 reads "الم"; 9:1 unchanged; 27:30 keeps its basmala.

## 4. What the builder checks

`checkTanzilText` in `apps/app/scripts/build-indopak-pack.mjs` rejects the file unless it has exactly 6,236 `surah|ayah|text` rows, starts at 1:1 and ends at 114:6, carries the "PLEASE DO NOT REMOVE OR CHANGE THIS COPYRIGHT BLOCK" block naming Tanzil, and is the "Simple" text type (the Uthmani download is rejected).

## 5. Automated checks in the app

- `apps/app/src/lib/indopak/imlaei.test.ts` — all ayahs read, copyright lines skipped, basmala handling for surahs 1, 2, 9 and 114 (matched by letters, so a differently vowelled basmala is hidden too, and an ayah that only starts like it is left whole), an incomplete file refused.
- `apps/app/src/lib/indopak/pack.test.ts` — the manifest's Imla'i file is read once; a pack without it fails clearly; a failed download is retried.
- `apps/app/src/lib/indopak/pack-store.test.ts` — the text file is read as stored (native and web).
- `apps/app/src/hooks/use-quran-script.test.ts` — Imla'i text swapped in the app face; Uthmani kept while downloading; failure surfaced.

These run on a synthetic fixture (`buildTanzilText()` in `src/test-support/fixtures/quran.ts`), not on the real Tanzil file.

## 6. Human review — pending

- [ ] Build the pack and record the hosted file's sha256 in §1.
- [ ] Spot-check at least 20 ayahs with Script = Imla'i against tanzil.net (Simple), including the first ayah of several surahs, 9:1 and 27:30.
- [ ] Confirm the text renders with all its marks on iOS, Android, web and TV.
- [ ] Re-read the Tanzil licence page (<https://tanzil.net/docs/text_license>) and confirm §2 still matches.
- [ ] Owner sign-off.
