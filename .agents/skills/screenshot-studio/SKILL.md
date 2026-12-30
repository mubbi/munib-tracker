---
name: screenshot-studio
description: Generate App Store and Google Play marketing screenshots for Munib Tracker — native Maestro capture, screenshot-studio frames, localized copy, export at store resolutions, distribute to apps/app/store-assets. Use when creating store assets, refreshing app captures, updating screenshot copy, exporting new locales, or preparing App Store Connect / Play Console listings.
---

# Store assets & screenshot automation (Munib Tracker)

Two-stage pipeline:

1. **Native capture** — Maestro scripts drive Android/iOS emulators, seed demo data, screenshot every screen × locale × theme.
2. **Screenshot Studio** — Next.js editor composes headlines + device frames at exact store resolutions.

Canonical overview: [`docs/STORE_ASSETS.md`](../../../docs/STORE_ASSETS.md).

## When to use

- User asks for store screenshots, Play feature graphic, or App Store marketing frames
- Refreshing raw app captures after UI changes
- Updating localized screenshot **copy** (en / ar / ur)
- Regenerating exports after new captures
- Adding a new slide or device deck
- Validating capture script structure (`pnpm screenshots:validate`)

## Architecture

| Piece                                         | Path                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| Native capture (Maestro)                      | `apps/app/scripts/screenshots/`                                          |
| Editor (Next.js, standalone npm)              | `tools/screenshot-studio/`                                               |
| Shared locales, capture files & slide names   | `packages/store-screenshots/spec.json` (scripts read this)               |
| Full native matrix                            | `apps/app/store-assets/captures-native/{android\|ios}/<locale>/<theme>/` |
| Studio inputs (8 files/locale/platform/theme) | `apps/app/store-assets/captures/{android\|ios}/<locale>/<theme>/`        |
| Final PNG outputs                             | `apps/app/store-assets/ios/…`, `android/…`                               |
| Project state (git-tracked)                   | `tools/screenshot-studio/app-store-screenshots.json`                     |

The studio is **not** in the pnpm workspace. Run `npm install` inside `tools/screenshot-studio`.

## Full workflow

### Phase A — Native captures (optional but recommended)

Automates realistic screenshots with pre-seeded demo data. Requires Maestro CLI + dev build + emulator.

```bash
pnpm screenshots:validate                    # CI-safe structure check
pnpm screenshots:android                     # or screenshots:ios (macOS)
pnpm sync:screenshot-captures              # after aliases land in captures/ (syncs STUDIO_THEME, default light)
```

**Filter env vars:** `LOCALES`, `THEMES`, `SCENES`, `GROUPS`, `SKIP_EMULATOR` / `SKIP_SIMULATOR`, `SKIP_BUILD`, `VALIDATE_ONLY`, `SCENE_BATCH`.

**TV:** `pnpm screenshots:tvos` / `screenshots:android-tv` / `screenshots:tv` validate only; `RUN_CAPTURE=1` writes `apple-tv-1080p/` / `android-tv-1080p/` PNGs (needs an `EXPO_TV=1` build — see `docs/TV.md`).

**Watch:** `pnpm screenshots:watch` (macOS) — `WATCH_SIMULATOR_DEVICE`, `IOS_SIMULATOR_DEVICE`, `SCENES`, `SKIP_BUILD`, `SKIP_SIMULATOR`.

**Locales:** defaults to every Expo `AppLocale` (from `packages/shared/src/i18n/app-locale.ts`). Marketing studio decks use the subset in `packages/store-screenshots/spec.json` (en/ar/ur).

**Scene groups:** `tabs`, `track`, `read`, `supplicate`, `learn`, `more`, `settings` (53 scenes in `lib/scenes.mjs`).

Android and iOS share Maestro batching (`lib/run-maestro-batches.mjs`). iOS requires macOS. Watch uses App Group seeding + `simctl` (no Maestro).

After each capture run (light and dark), `STUDIO_ALIASES` copies key scenes into `captures/<platform>/<locale>/<theme>/` as the studio JPEG filenames (`home.jpg`, `tracker.jpg`, …). See `apps/app/scripts/screenshots/lib/config.mjs`. Android and iOS use separate folders.

Manual capture is still valid: place JPEGs/PNGs under `captures/<android|ios>/<locale>/<theme>/` yourself (native resolution). The studio syncs the `STUDIO_THEME` folder — default `light` (`spec.json` → `studioTheme`); set `STUDIO_THEME=dark` to use dark captures.

### Phase B — Studio frames & export

```bash
# all from the repo root
npm --prefix tools/screenshot-studio install  # once
pnpm sync:screenshot-brand-assets  # Munib icon + logo from apps/app/assets/images/
pnpm seed:screenshot-studio    # refresh decks + en/ar/ur copy
pnpm sync:screenshot-captures  # copies captures → public/screenshots/app/
pnpm dev:screenshot-studio     # http://localhost:3010
# Export each device tab → writes tools/screenshot-studio/exports/
# (or headless, with the editor running: pnpm export:screenshot-studio)
pnpm distribute:screenshot-exports
```

If `sync-app-screenshots.mjs` reports missing files, run native capture or add images under `apps/app/store-assets/captures/<android|ios>/<locale>/<theme>/`.

**Brand assets:** `public/app-icon.png` must be the Munib Tracker app icon (not a placeholder from another project). Refresh with `pnpm sync:screenshot-brand-assets` or `pnpm generate:app:brand-assets` (also runs at end of `pnpm seed:screenshot-studio`).

Required capture files (see `packages/store-screenshots/spec.json`):

- `home.jpg`, `tracker.jpg`, `qaza.jpg`, `zikr.jpg`, `quran.jpg`, `qibla.jpg`, `names-of-allah.jpg`, `tasbeeh.jpg`

### Copy changes

Edit **`tools/screenshot-studio/scripts/seed-project.mjs`** (not the JSON by hand for bulk locale work), then re-run `pnpm seed:screenshot-studio`.

Copy rules:

- One idea per slide; 3–5 words per line; use `\n` for line breaks
- One `**emphasis**` phrase per headline (renders as emerald gradient)
- Use canonical Islamic terms in English: **Salah**, **Zikr**, **Qaza** (not Namaz/Dhikr/Qadha in marketing English)

### Export in the editor

1. Select device tab: iPhone → Android Phone → iPad → tablets → Feature Graphic
2. Switch locale to verify ar/ur RTL headlines
3. **Export bundle** for each device (writes to `exports/`, not a browser zip)
4. Run `pnpm distribute:screenshot-exports`

For **tablet-only English** sets: temporarily set `"locales": ["en"]` in `app-store-screenshots.json`, export, then re-seed to restore all locales.

## Device export sizes

From `tools/screenshot-studio/src/lib/constants.ts` (mirrors `packages/store-screenshots`):

| Device                | Export                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| iPhone                | 1320×2868 (6.9"), 1242×2688 (6.5")                                                                          |
| iPad                  | 2064×2752 (13")                                                                                             |
| Android phone         | 1080×1920                                                                                                   |
| Android 7"            | 1200×1920 portrait, 1920×1200 landscape                                                                     |
| Android 10"           | 1600×2560 portrait, 2560×1600 landscape                                                                     |
| Feature graphic       | 1024×500                                                                                                    |
| Amazon Appstore       | Promo 1024×500 · Fire TV icon 1280×720 · background 1920×1080 · featured bg 1920×720 · featured logo 640×260 |
| Apple Watch           | 422×514 (Ultra 3) — via `pnpm screenshots:watch`, not Screenshot Studio                                     |
| Apple TV / Android TV | 1920×1080 — via `pnpm screenshots:tvos` / `screenshots:android-tv` (`RUN_CAPTURE=1`), not Screenshot Studio |

## Amazon Appstore (Fire tablet + Fire TV)

English + French (`spec.json` → `amazon`). Screenshots are **raw native captures** (Amazon: "Only show the app itself"): tablet from `captures-native/android-tablet/<locale>/light`, Fire TV from `android-tv-1080p/<locale>`. Graphics are the five Amazon decks on the studio's Android tab. `EXPORT_PLATFORMS=amazon pnpm distribute:screenshot-exports` assembles `apps/app/store-assets/amazon/{tablet,fire-tv}/`. Rules and commands: `docs/STORE_ASSETS.md` → "Amazon Appstore".

## Apple Watch captures

Maestro does **not** support watchOS. Use the separate simctl pipeline:

```bash
pnpm screenshots:watch
# SCENES=schedule,morning SKIP_BUILD=1 pnpm screenshots:watch
```

Seeds `widget_snapshot_v1` into the watch App Group, screenshots Ultra 3, writes:

- `store-assets/captures-native/watch/en/<scene>.png`
- `store-assets/ios/screenshots/watch-ultra-3/en/{01-schedule,02-morning,03-location}.png`

Upload that single size in App Store Connect (Apple scales to smaller watches). Watch UI is English-only today.

## Theme

Studio theme id: **`munib-tracker`** — charcoal `#060a09`, inverted slides `#0d4235`, accent `#34d399`, Plus Jakarta Sans. Matches `apps/marketing-web` globals.

## Adding a new screen to captures

1. Add scene to `apps/app/scripts/screenshots/lib/scenes.mjs` (route, waitMs, group, optional interact steps)
2. If needed for marketing decks, add to `STUDIO_ALIASES` in `lib/config.mjs` and `captureFiles` in `packages/store-screenshots/spec.json`
3. Update `seed-project.mjs` deck paths
4. Run `pnpm screenshots:validate`

## Do not

- Add `tools/screenshot-studio` to `pnpm-workspace.yaml` (standalone npm project)
- Hand-edit generated PNGs in `store-assets` — regenerate via the studio
- Commit `tools/screenshot-studio/exports/` or `node_modules/` (gitignored)
- Run full `screenshots:android`/`ios`/`watch` in CI (long-running; use `screenshots:validate` instead)

## Related

- [`docs/STORE_ASSETS.md`](../../../docs/STORE_ASSETS.md) — pipeline diagram + command table
- `apps/app/scripts/screenshots/README.md` — Maestro capture details
- `tools/screenshot-studio/README.md` — editor details
- `apps/app/store-assets/README.md` — output layout
- `.agents/skills/expo-deployment/` — store submission after assets are ready
