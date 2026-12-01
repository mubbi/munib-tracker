# Proof log: Qur'an practice listener (word following, missed / wrong words, end-of-ayah result)

- **Feature:** in Qur'an practice the person recites the ayah on screen; words light up as they are heard, the take ends by itself after the last word, and a result card lists what was heard, what to try again, what was missed and what the listener was not sure about. Everything runs **on the device**; audio is never stored or sent.
- **Code:** `apps/app/src/lib/quran-companion/engine/` (`tilawa-adapter.ts`, `zipformer-verdicts.ts`, `fastconformer-follower.ts`), `audio/voice-activity.ts`, `take-end.ts`, `reduce-session.ts`, `apps/app/src/hooks/use-practice-session.ts`, `components/quran/practice-ayah-result.tsx`, and the `@tilawa/core` patch (`patches/@tilawa__core@0.4.0.patch`: `setAnchor`, `takeVerdicts`).
- **Review:** AI review with measurements, 2026-12-01. **Not yet run on a phone** — see §5.
- **Scripture in the UI:** none typed. The ayah and its words are the bundled text / Quran.com study words; the listeners' own pinned corpora are only compared against.
- **Wording:** the result never says "wrong", "correct" or a score. Groups are _Matched_, _Try again_, _Missed_, _Not sure_, _Not reached_. It is a practice aid, not a ruling on a recitation.

## 1. What was wrong (found 2026-12-01)

| #   | Fault                                                                                                                                                                                       | Effect on a learner                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1   | Follow mode ran the Zipformer engine in tracking mode with no expected ayah, so it had to win a whole-Qur'an search before reporting a word. The other modes waited for 12 phonemes.        | Nothing shown at all on 7 of 13 short ayahs; 3–9 s late on the rest. One-word ayahs never tracked in any mode. |
| 2   | FastConformer practice used `@tilawa/core`'s "which ayah is this?" tracker, which re-transcribes the growing take.                                                                          | Words late, sparse or never.                                                                                   |
| 3   | The study-row ↔ engine-word alignment could latch a word onto the basmala the FastConformer corpus prepends to a surah's first ayah (112:1 "ٱللَّهُ", 110:1, 55:1 "ٱلرَّحْمَٰنُ").                   | Results on the wrong words or on none — also on the "Check pronunciation" screen.                              |
| 4   | The engine queue dropped audio older than 2 s when the phone was busy.                                                                                                                      | Silently missed words.                                                                                         |
| 5   | `word_progress` lists the engine's "ok" and "unsure" words together as matched, and its "wrong" / "skipped" verdicts never reached the app.                                                 | Swapped words shown as heard; skipped words shown only as a vague "not sure".                                  |
| 6   | Nothing on screen reacted to the voice until a word was recognised, and the take stayed open for 1.2 s after the last word was marked (or for ever, when the last word was not recognised). | A blank screen while speaking; no result without tapping stop.                                                 |

## 2. What changed

- **Known ayah, no search.** `setAnchor` (patch) locks the Zipformer tracker onto the take's ayah as soon as three phonemes are heard that are not an isti'adha / basmala still being said; later searches in the take stay inside that ayah. FastConformer practice has its own follower.
- **Verdicts, not accumulation.** Zipformer practice is marked from the engine's settled per-word verdicts (`takeVerdicts`, patch) — rules in `zipformer-verdicts.ts`. FastConformer practice is judged with the pronunciation check's forced alignment (`liveProgress` during the take, `assessTake` at the end), whose calibration is logged in [`pronunciation-assessment.md`](./pronunciation-assessment.md).
- **Tracking mode for every practice mode (Zipformer).** The engine's correction mode (issue → acknowledge → restart at the next word) caught no more of the test mistakes and flagged about 2.5× as many correct neighbouring words.
- **Basmala-safe alignment** (`quran-pronunciation/study-alignment.ts`) for the pronunciation hooks; the FastConformer follower works on the ayah without the basmala.
- **No dropped audio:** 160 ms chunks, 30 s queue.
- **"Hearing you…"** from the microphone level (`voice-activity.ts`) the moment a voice is picked up, and the take ends by itself once every word is marked and the reciter has been quiet for 0.4 s — or, on the last word only, after 2.5 s of quiet when that word was not recognised (`take-end.ts`). A pause anywhere else never ends a take.

## 3. Measurements

**All numbers are measured on reference recitation and on clips cut from it.** They are not a claim about learners' voices, children, accents or noisy rooms.

- **Audio:** everyayah recitations already streamed by the app — Husary (13 ayahs: Al-Fatihah, 112:1–2, 103, 2:255) and Alafasy (31 ayahs from 30 surahs, incl. 2:286, 24:35, the disconnected letters 2:1 / 19:1 / 36:1 / 50:1 / 68:1). 44 ayahs, 392 engine words. Nothing was recorded or stored for this; the harness ran outside the repo.
- **Mistake clips (129, from 15 of those ayahs):** a word **cut out** (42), a word **replaced** by a word of another ayah by another reciter (42), the **last word left unsaid** (15), **stopped half-way** (15), and the untouched clip (15). Cuts use the FastConformer forced alignment's own word spikes.
- **Harness:** the app's real `createTilawaEngine`, reducer and take-end rule, in Node with `onnxruntime-web` (wasm) and the pinned model files. Desktop only.

### 3.1 Correct recitation (44 ayahs)

| Listener / engine mode        | Live word feedback           | Never tracked | Words flagged "try again" / "missed" | Words left "not sure" |
| ----------------------------- | ---------------------------- | ------------- | ------------------------------------ | --------------------- |
| Zipformer — before (Follow)   | see §1 row 1                 | 7 of 13       | 0                                    | —                     |
| Zipformer — after (all modes) | 44 of 44 (both engine modes) | 0             | 1 of 392 (18:10)                     | 3 (2:255 ×2, 18:10)   |
| FastConformer — after         | 44 of 44                     | 0             | 1 (2:286, a 53 s ayah)               | 0                     |

- First feedback 0.7–2.1 s into the clip for most ayahs (the clips start with silence); 3–6 s for some ayahs that open with disconnected letters.
- Basmala said first, a 4 s and a 10 s thinking pause mid-ayah, and microphone levels down to 1 % all tracked the same.

### 3.2 Mistakes (129 clips)

Zipformer, raw verdict rule (`zipformer-verdicts.ts`), tracking mode:

| Clip kind        | Mistake words | No longer "heard" | Of those, flagged (try again / missed) |
| ---------------- | ------------- | ----------------- | -------------------------------------- |
| Word cut out     | 42            | 42                | 40                                     |
| Word replaced    | 42            | 38                | 36                                     |
| Last word unsaid | 15            | 13                | 3 (10 "not reached")                   |
| Stopped half-way | 67            | 65                | 0 (65 "not reached")                   |

- Other (correct) words in those clips: 894 heard, 21 flagged, 4 not sure, 16 not reached of 935 — mostly the neighbours of a splice.
- **The engine cannot reliably tell a skipped word from a wrong one:** 19 of the 42 cut-out words came back "wrong". The card therefore words both softly.
- Through the real adapter + reducer: cut-out word not shown as heard in 42 of 42 clips (flagged in 39), replaced word in 39 of 42 (flagged in 36), unsaid last word in 13 of 15, the unread half in 14 of 15; the 15 untouched clips came back fully matched with no flag.
- FastConformer through the real adapter + reducer: cut-out word not shown as heard in 40 of 42 clips (flagged in 25), replaced word in 26 of 42 (flagged in 20), unsaid last word in 12 of 15, the unread half in 12 of 15; the 15 untouched clips came back with no flag.

### 3.3 End of the ayah (44 correct ayahs, followed by 6 s of room tone)

| Listener      | Ended by itself | Ended before the last sound | After the last sound (median / max) |
| ------------- | --------------- | --------------------------- | ----------------------------------- |
| Zipformer     | 44 of 44        | 0                           | 0.4 s / 2.2 s                       |
| FastConformer | 44 of 44        | 0                           | 0.5 s / 3.1 s                       |

Flushing the engine after that took 0.1–0.2 s (Zipformer) and 0.2–2 s (FastConformer, by take length) on the desktop.

## 4. Known limits

- **Not 100 %.** About one swapped word in ten is still shown as heard by Zipformer, and FastConformer catches fewer (its calibration's own gate: 56 % of spliced mistakes at 0.7 % false flags). One correctly recited word in a few hundred is flagged or left "not sure".
- **Stopping on a word (waqf)** drops its ending; the engine calls that "unsure" and the app counts it as heard. A mispronunciation that only drops sounds can therefore pass.
- **FastConformer on ayahs longer than about 40 s** re-reads audio in parts and can add a false flag (seen: one on a 53 s ayah). Zipformer is the default listener.
- **The last word** is marked only after about a second of quiet (the engine settles a word once it knows nothing follows), so the result appears roughly 1.5–2 s after the reciter stops, plus the phone's time to flush the engine.
- **Tajweed is not judged** here (see [`tajweed-coaching.md`](./tajweed-coaching.md)).

## 5. Not verified

- **No device run.** Speed on a mid-range phone, the iOS / Android capture path and real microphones in real rooms are untested with these changes.
- **No learner audio.** Every clip is a professional reciter; real mistakes (a wrong vowel, a similar ayah's word, hesitation and restarts) are not the same as a spliced word.
- **The voice-level thresholds** (`voice-activity.ts`) were tuned on this audio plus synthetic room tone.
