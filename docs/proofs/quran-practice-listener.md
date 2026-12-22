# Proof log: Qur'an practice listener (word following, missed / wrong words, end-of-ayah result)

- **Feature:** in Qur'an practice the person recites the ayah on screen. Words light up as they are heard, the take ends by itself after the last word, and a result card lists what was heard, what to try again, what was missed and what the listener was not sure about. Everything runs **on the device**; audio is never stored or sent.
- **Code:** `apps/app/src/lib/quran-companion/`:
  - `engine/tilawa-v3.ts`, `engine/tilawa-backend.ts` and `map-tilawa-event.ts`: the Zipformer listener on `@tilawa/core` 2.5.1;
  - `engine/tilawa-adapter.ts` and `engine/fastconformer-follower.ts`: the FastConformer listener;
  - `audio/voice-activity.ts`, `take-end.ts`, `reduce-session.ts`;
  - `apps/app/src/hooks/use-practice-session.ts` and `components/quran/practice-ayah-result.tsx`.
- **Review:** AI review with measurements, 2026-12-22 (D11), for the move to `@tilawa/core` 2.5.1 and the tilawa-v3 lite model (D92). It replaces the 2026-12-01 review of the 0.4.0 Zipformer, whose model upstream deleted; that review is in git history. **Not yet run on a phone.** See §5.
- **Scripture in the UI:** none typed. The ayah and its words come from the bundled text and Quran.com study words. The listener's own reference (`ref-v3`, from the Tanzil Uthmani text) is only compared against.
- **Wording:** the result never says "wrong", "correct" or a score. The groups are _Matched_, _Try again_, _Missed_, _Not sure_ and _Not reached_. It is a practice aid, not a ruling on a recitation.
- **Decision:** _Try again_ and _Missed_ are **on** for the v3 Zipformer listener (`confirmedMismatchEnabled: true` in `packages/shared/src/recitation-models.json`). The reasons are in §3; the limits are in §4–§5.

## 1. Why this review

Upstream (yazinsai/tilawa) deleted the 0.x Zipformer model and corpus releases when it moved to `@tilawa/core` 2.x. The recommended listener could no longer be downloaded. 2.x is a different engine:

- a new streaming Zipformer (tilawa-v3, MIT);
- a phoneme reference, `ref-v3`;
- an event schema (`position` / `checker`);
- a mistake checker that confirms each mistake on its own, a fixed time after the word.

Nothing measured for 0.4.0 carries over, so every number below is new.

## 2. How the app uses the engine

- **One memorization session per take**, over the take's ayah only (`startMemorization({ surah, fromAyah: ayah, toAyah: ayah })`). The tracker never searches the whole Qur'an during practice, so the 0.4.0 `setAnchor` patch is not needed.
- **Upstream session policy, unchanged.** A suspected mistake is confirmed 2.5 s after its word, at confidence 0.6 or more, and self-corrections are not counted. These are the settings upstream published its precision with.
- **Mapping (`map-tilawa-event.ts`):**
  - A word is _heard_ once a `locked` position reaches it inside the ayah.
  - A confirmed `wrong_word` → _Try again_.
  - A confirmed `omitted_word` / `skipped_passage` → _Missed_.
  - `uncertain` → _Not sure_; `resolved` (corrected) → back to heard.
  - A `suspected` omission is shown only once the reciter has read past it (`due`, as the schema says); every other `suspected` mistake is hidden.
  - Words the tracker skipped without a checker decision are shown as _Not sure_, never red.
- **One-word ayahs** (disconnected letters such as الٓمٓ 2:1, يسٓ 36:1) never reach `locked` in a one-ayah session. The tracker locks on a continuation, and there is none. On those ayahs only, an `acquiring` position on the word at confidence ≥ 0.9 counts as heard. Reciting a different ayah gives `ambiguous` instead, so this does not mark wrong audio as heard.
- **No telemetry, no Tilawa downloads.** The engine is built with `createEngine` on the app's own ORT session and the app's checksum-verified files (D91). `createTilawa`, the platform entries and the v5 word verifier are never used. `engine/tilawa-telemetry-guard.test.ts` fails the build if that changes, including when an upstream update wires telemetry into the root entry.
- **Unchanged from 2026-12-01:** voice-level feedback, the end-of-take rule (0.4 s of quiet once every word is marked; 2.5 s on an unrecognised last word), 160 ms chunks with a 30 s queue, and basmala-safe alignment.

## 3. Measurements

**Every number here was measured on reference recitation and on clips cut from it.** None of it is a claim about learners' voices, children, accents or noisy rooms.

- **Audio:** everyayah recitations the app already streams.
  - Husary, 13 ayahs: Al-Fatihah, 112:1–2, 103 and 2:255.
  - Alafasy, 31 ayahs from 30 surahs, including 2:286, 24:35 and the disconnected letters 2:1, 19:1, 36:1, 50:1 and 68:1.
  - In total 44 ayahs and 476 engine words (`ref-v3` words).
  - A one-word probe added 3:1, 20:1, 26:1, 40:1, 44:1 and 45:1.
- **Mistake clips (135, from 15 of those ayahs):**
  - a word **cut out** at ¼, ½ and ¾ of the ayah (45);
  - a word **replaced** with a word of similar length, but a different consonant skeleton, from the other reciter's 2:255 (45);
  - the **last word left unsaid** (15);
  - **stopped half-way** (15);
  - the untouched clip (15).
- **Harness:** `apps/app/scripts/quran-practice-listener-eval.mjs` (local only, never in CI). It runs the app's real `createTilawaV3Engine`, alignment, reducer and take-end rule in Node, with `onnxruntime-web` (wasm) and the pinned, SHA-256-checked model files. It ran on a desktop only. Audio was cached under `node_modules/.cache`; nothing was recorded or committed.
- **Fixtures:** `--fixtures` records the engine's real events for the unit tests into `__fixtures__/tilawa-v1-events.json` (5 practice takes and 2 free-recitation takes).

### 3.1 Correct recitation (44 ayahs, 476 words)

| Listener                          | Live word feedback | Never tracked | Words flagged _Try again_ / _Missed_ | Words left _Not sure_ |
| --------------------------------- | ------------------ | ------------- | ------------------------------------ | --------------------- |
| Zipformer v3 (`@tilawa/core` 2.5) | 44 of 44           | 0             | **0**                                | **0**                 |
| _Zipformer 0.4.0 (2026-12-01)_    | 44 of 44           | 0             | 1 of 392                             | 3                     |

- First feedback came a median of 1.6 s into the clip (the clips start with silence).
- One-word probe: 5 of 6 tracked. **طه (20:1) is never recognised**, even when the take declares it; this is an upstream limit. All five disconnected-letter ayahs in the main set track.

### 3.2 Mistakes (135 clips)

| Clip kind        | Mistake words | No longer "heard" | Flagged                         | Left _Not sure_ |
| ---------------- | ------------- | ----------------- | ------------------------------- | --------------- |
| Word cut out     | 45            | 43                | 40, all _Missed_                | 3               |
| Word replaced    | 45            | 30                | 22 (17 _Try again_, 5 _Missed_) | 8               |
| Last word unsaid | 15            | 15                | 0; all 15 _Not reached_         | 0               |
| Stopped half-way | 164           | 164               | 0; all 164 _Not reached_        | 0               |
| Untouched        | 0             | —                 | —                               | —               |

**Correct words in the same clips:** 3,240 across the 44 correct ayahs and all 135 mistake clips.

| Where                | Words | Heard | Flagged | _Not sure_ |
| -------------------- | ----- | ----- | ------- | ---------- |
| Correct ayahs        | 476   | 476   | 0       | 0          |
| Cut-out clips        | 966   | 960   | 1       | 5          |
| Replaced clips       | 966   | 962   | 0       | 4          |
| Last-word / half-way | 495   | 495   | 0       | 0          |
| Untouched clips      | 337   | 337   | 0       | 0          |

- **1 false flag in 3,240 correct words.** It came in a clip that did contain a mistake: on 25:63 the flag landed on the word next to the cut instead of on the cut. No mistake-free take had any flag.
- The 0.4.0 listener this replaces, with _Try again_ on, flagged 21 of 935 neighbouring words in its mistake clips.
- **Skipped versus wrong is now told apart:** every flagged cut came back _Missed_ (0.4.0 called 19 of 42 "wrong"). A replaced word comes back _Try again_ in most cases, but sometimes _Missed_.
- In the replaced clips the checker also confirmed 2 added words; these reach the reducer as `extra`.
- **Decision:** with no false flag on any mistake-free take and about one in three thousand overall, the v3 listener may show _Try again_ and _Missed_. The card's soft wording stays.

### 3.3 End of the ayah (44 correct ayahs, followed by 6 s of room tone)

| Listener     | Ended by itself | Ended before the last sound | After the last sound (median / max) | Flush (median / max) |
| ------------ | --------------- | --------------------------- | ----------------------------------- | -------------------- |
| Zipformer v3 | 44 of 44        | 1 (103:1, 0.1 s before)     | 0.7 s / 1.6 s                       | 22 ms / 30 ms        |

### 3.4 FastConformer

**Not re-measured.** The FastConformer listener still runs on `@tilawa/core` 0.4.0 (as `@tilawa/core-legacy`), with the same files and code as in the 2026-12-01 review:

- cut-out word not heard in 40 of 42 clips (flagged in 25);
- replaced word not heard in 26 of 42 (flagged in 20);
- one false flag on a 53 s ayah.

Its calibration is logged in [`pronunciation-assessment.md`](./pronunciation-assessment.md).

## 4. Known limits

- **Not 100 %.** About one replaced word in three is still shown as heard (15 of 45), and a few more stay _Not sure_. A swap with a similar-sounding word is the hardest case. The checker confirms a mistake about 2.5 s after the word, so a flag appears a moment after the reciter has moved on.
- **طه (20:1)** is not recognised. Practice shows it as unheard and the reciter can mark it themselves.
- **Stopping on a word (waqf)** and tajweed are not judged (see [`tajweed-coaching.md`](./tajweed-coaching.md)). A mispronunciation that only changes sounds can pass.
- **The last word** is marked about 0.7 s after the reciter stops (up to 1.6 s), plus the phone's time to flush the engine.
- **Web, iOS and Android all use the lite model** (25 MB). Upstream reports a slightly higher recall for lite than for full at the same precision.

## 5. Not verified

- **No device run.** Speed on a mid-range phone, the iOS / Android capture path and real microphones in real rooms are untested with the new engine. Device QA is listed in [`docs/BACKLOG.md`](../BACKLOG.md).
- **No learner audio.** Every clip is a professional reciter. Real mistakes (a wrong vowel, a word from a similar ayah, hesitations and restarts) are not the same as a spliced word.
- **The voice-level thresholds** (`voice-activity.ts`) were tuned on the 2026-12-01 audio plus synthetic room tone.
- **The v5 word verifier** (pronunciation-level checks) is not used. Evaluating it needs its own review.
