#!/usr/bin/env node
/**
 * Qur'an practice listener — D11 proof measurements (docs/proofs/quran-practice-listener.md)
 * and the recorded engine fixtures (`src/lib/quran-companion/__fixtures__/tilawa-v1-events.json`).
 *
 * LOCAL / MANUAL ONLY. Not a CI job. Desktop numbers — never a claim about phones or learners.
 *
 * - Engine: the app's real `createTilawaV3Engine` (`@tilawa/core` 2.x, `createEngine`: no
 *   telemetry, no download by Tilawa) on `onnxruntime-web` (wasm) in Node, with the pinned
 *   files from `recitation-models.json`, read from the web build's D91 cache
 *   (`node_modules/.cache/munib-recitation-models/<sha256>`, filled by
 *   `scripts/fetch-recitation-models.mjs`) and re-checked against their SHA-256.
 * - Screen logic: the real §6 alignment (`alignPracticeWords`, Quran.com study words), session
 *   reducer, take-end rule and voice-activity detector, fed in 160 ms chunks as the screen does.
 * - Audio: Quran.com recitations the app already streams (Husary id 6, Alafasy id 7) with
 *   Quran.com's word segments (the practice word-highlight source). Mistake clips are cut from
 *   them at those segments: a word cut out, a word replaced by another reciter's word from
 *   another ayah, the last word left unsaid, stopped half-way, plus the untouched clip. Nothing is
 *   recorded; everything is cached under `node_modules/.cache/munib-practice-listener-eval/`.
 * - "Try again" is measured switched on (`confirmedMismatchEnabled`), so the proof can decide it;
 *   with it off, every flag reads "not sure" instead.
 *
 * Needs `afconvert` (macOS) or `ffmpeg` on PATH to decode MP3.
 * Usage: node scripts/quran-practice-listener-eval.mjs [--quick] [--fixtures]
 *   --fixtures  also rewrite the recorded v1 event fixtures.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, "..");
const repoRoot = join(appRoot, "..", "..");
const srcRoot = join(appRoot, "src");
const sharedSrc = join(repoRoot, "packages", "shared", "src");
const cacheDir = join(repoRoot, "node_modules", ".cache", "munib-practice-listener-eval");
const modelCache = join(repoRoot, "node_modules", ".cache", "munib-recitation-models");
const args = new Set(process.argv.slice(2));
const QUICK = args.has("--quick");

// The app's TS modules: `@/` paths, extensionless siblings, workspace packages, JSON default
// imports without attributes, and Sentry (React Native) stubbed out.
const SENTRY_STUB = "data:text/javascript,export function captureAppException(){}";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/sentry") return { url: SENTRY_STUB, shortCircuit: true };
    let target = specifier;
    if (specifier.startsWith("@/")) target = pathToFileURL(join(srcRoot, specifier.slice(2))).href;
    else if (specifier.startsWith("@munib-tracker/shared/")) {
      target = pathToFileURL(
        join(sharedSrc, specifier.slice("@munib-tracker/shared/".length)),
      ).href;
    }
    try {
      return next(target, context);
    } catch (error) {
      if (!/\.[cm]?[jt]sx?$|\.json$/.test(target)) {
        for (const ext of [".ts", ".tsx", "/index.ts"]) {
          try {
            return next(`${target}${ext}`, context);
          } catch {}
        }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith(".json") && !url.includes("/node_modules/")) {
      const source = readFileSync(fileURLToPath(url), "utf8");
      return { format: "module", source: `export default ${source};`, shortCircuit: true };
    }
    return next(url, context);
  },
});

const req = createRequire(join(appRoot, "package.json"));
const ort = req("onnxruntime-web");
ort.env.wasm.numThreads = 1;
const tilawa = await import(pathToFileURL(req.resolve("@tilawa/core")).href);
const app = async (path) => import(pathToFileURL(join(srcRoot, path)).href);
const { RECITATION_MODELS, TILAWA_V3_MODEL_ID } = await app("constants/recitation-models.ts");
const { createTilawaV3Engine } = await app("lib/quran-companion/engine/tilawa-v3.ts");
const { alignPracticeWords } = await app("lib/quran-companion/align-words.ts");
const { createAyahState, createSessionState, reduceSession, beginTake } = await app(
  "lib/quran-companion/reduce-session.ts",
);
const { shouldEndTake } = await app("lib/quran-companion/take-end.ts");
const { createVoiceActivity } = await app("lib/quran-companion/audio/voice-activity.ts");

mkdirSync(cacheDir, { recursive: true });

// ── Pinned listener files ──────────────────────────────────────────────────────
const spec = RECITATION_MODELS["tilawa-zipformer"];
function pinned(file) {
  const path = join(modelCache, file.sha256);
  if (!existsSync(path)) {
    throw new Error(
      `${file.fileName} not cached: run node scripts/fetch-recitation-models.mjs first`,
    );
  }
  const bytes = readFileSync(path);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== file.sha256) throw new Error(`${file.fileName}: sha256 ${sha} is not the pin`);
  return bytes;
}
const modelFile = spec.files.find((f) => f.kind === "model");
const refFile = spec.files.find((f) => f.fileName === "ref-v3.json");
const modelBytes = pinned(modelFile);
const reference = JSON.parse(pinned(refFile).toString("utf8"));
const assets = { modelBytes: modelBytes.buffer.slice(0), json: { "ref-v3.json": reference } };
const platform = {
  async loadOrt() {
    return ort;
  },
  async createSession(o, a) {
    // Same options as the web listener (`WEB_SESSION_OPTIONS`).
    return o.InferenceSession.create(new Uint8Array(a.modelBytes), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
  },
};
// Measured with "try again" switched on (see the header).
spec.confirmedMismatchEnabled = true;

// ── Quran.com data (cached) ────────────────────────────────────────────────────
async function cachedJson(name, url) {
  const path = join(cacheDir, name);
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8"));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const json = await res.json();
  writeFileSync(path, JSON.stringify(json));
  return json;
}

async function studyWords(key) {
  const json = await cachedJson(
    `words-${key.replace(":", "_")}.json`,
    `https://api.quran.com/api/v4/verses/by_key/${key}?words=true&word_fields=text_uthmani`,
  );
  return json.verse.words.filter((w) => w.char_type_name === "word").map((w) => w.text_uthmani);
}

const DECODER = spawnSync("afconvert", ["-h"]).status != null ? "afconvert" : "ffmpeg";

function decode(mp3, wav) {
  if (DECODER === "afconvert") {
    execFileSync("afconvert", ["-f", "WAVE", "-d", "LEF32@16000", "-c", "1", mp3, wav]);
  } else {
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-y",
      "-i",
      mp3,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "wav",
      "-c:a",
      "pcm_f32le",
      wav,
    ]);
  }
}

function readWav(wav) {
  const buf = readFileSync(wav);
  let o = 12;
  while (o < buf.length) {
    const id = buf.toString("ascii", o, o + 4);
    const size = buf.readUInt32LE(o + 4);
    if (id === "data") {
      return new Float32Array(
        buf.buffer.slice(buf.byteOffset + o + 8, buf.byteOffset + o + 8 + size),
      );
    }
    o += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${wav}`);
}

/** One ayah's 16 kHz PCM and word segments ([word 1-based, startMs, endMs]). */
async function recitation(reciter, key) {
  const json = await cachedJson(
    `seg-${reciter}-${key.replace(":", "_")}.json`,
    `https://api.quran.com/api/v4/recitations/${reciter}/by_ayah/${key}?fields=segments`,
  );
  const file = json.audio_files[0];
  const base = join(cacheDir, `audio-${reciter}-${key.replace(":", "_")}`);
  if (!existsSync(`${base}.wav`)) {
    if (!existsSync(`${base}.mp3`)) {
      // Quran.com gives a path on its own CDN or a protocol-relative mirror URL.
      const url = file.url.startsWith("//")
        ? `https:${file.url}`
        : /^https?:/.test(file.url)
          ? file.url
          : `https://verses.quran.com/${file.url}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`audio ${key}: HTTP ${res.status}`);
      writeFileSync(`${base}.mp3`, Buffer.from(await res.arrayBuffer()));
    }
    decode(`${base}.mp3`, `${base}.wav`);
  }
  const segments = (file.segments ?? [])
    .filter((s) => Array.isArray(s) && s.length >= 4)
    .map(([, word, start, end]) => ({ word, start, end }));
  return { pcm: readWav(`${base}.wav`), segments };
}

// ── Audio edits ────────────────────────────────────────────────────────────────
const SR = 16_000;
const at = (ms) => Math.max(0, Math.round((SR * ms) / 1000));
const concat = (parts) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
/** Deterministic room tone at about -60 dBFS. */
function roomTone(ms, seed = 7) {
  const out = new Float32Array(at(ms));
  let x = seed;
  for (let i = 0; i < out.length; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out[i] = ((x / 2147483648) * 2 - 1) * 0.001;
  }
  return out;
}
/** Consonant skeleton: no harakat, tatweel or Qur'anic marks; one alef form. */
function skeleton(word) {
  return word
    .normalize("NFC")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627");
}

/** [start, next word's start) of word `w` (1-based): the word and its trailing gap. */
function wordRange(segments, w, totalMs) {
  const s = segments.find((x) => x.word === w);
  const next = segments.find((x) => x.word === w + 1);
  return s ? [s.start, next ? next.start : totalMs] : null;
}

// ── Eval set ───────────────────────────────────────────────────────────────────
const HUSARY = 6;
const ALAFASY = 7;
const husaryAyahs = [
  "1:1",
  "1:2",
  "1:3",
  "1:4",
  "1:5",
  "1:6",
  "1:7",
  "112:1",
  "112:2",
  "103:1",
  "103:2",
  "103:3",
  "2:255",
];
const alafasyAyahs = [
  "2:286",
  "24:35",
  "2:1",
  "19:1",
  "36:1",
  "50:1",
  "68:1",
  "3:8",
  "4:1",
  "6:1",
  "9:1",
  "10:1",
  "13:28",
  "17:1",
  "18:10",
  "20:114",
  "21:87",
  "23:1",
  "25:63",
  "33:56",
  "39:53",
  "40:60",
  "55:13",
  "59:22",
  "67:1",
  "87:1",
  "93:5",
  "94:5",
  "97:1",
  "108:1",
  "114:1",
];
const correctSet = [
  ...husaryAyahs.map((key) => ({ reciter: HUSARY, key })),
  ...alafasyAyahs.map((key) => ({ reciter: ALAFASY, key })),
].slice(0, QUICK ? 8 : undefined);
/** Ayahs with five or more words for the mistake clips. */
const mistakeKeys = [
  [HUSARY, "1:7"],
  [HUSARY, "2:255"],
  [HUSARY, "103:3"],
  [ALAFASY, "2:286"],
  [ALAFASY, "24:35"],
  [ALAFASY, "3:8"],
  [ALAFASY, "4:1"],
  [ALAFASY, "13:28"],
  [ALAFASY, "17:1"],
  [ALAFASY, "18:10"],
  [ALAFASY, "21:87"],
  [ALAFASY, "25:63"],
  [ALAFASY, "33:56"],
  [ALAFASY, "39:53"],
  [ALAFASY, "59:22"],
].slice(0, QUICK ? 3 : undefined);
/** Donor words for replacements: the other reciter, another ayah. */
const donors = { [HUSARY]: [ALAFASY, "2:255"], [ALAFASY]: [HUSARY, "2:255"] };

// ── One take through the app's engine, reducer and take-end rule ───────────────
const CHUNK = at(160);
const engine = await createTilawaV3Engine(assets, platform);

async function runTake({ key, pcm, ayahWords, lastSoundMs, stopAtEnd = true }) {
  const [surah, ayah] = key.split(":").map(Number);
  const alignment = alignPracticeWords("", ayahWords, engine.engineWords(surah, ayah));
  let state = beginTake(createSessionState([createAyahState(ayah, ayahWords, alignment)]), ayah);
  let firstHeardMs = null;
  let t = 0;
  const unsubscribe = engine.subscribe((event) => {
    state = reduceSession(state, event);
    if (firstHeardMs == null && state.ayahs[ayah]?.states.some((s) => s === "matched"))
      firstHeardMs = t;
  });
  await engine.start({ surah, ayahStart: ayah, ayahEnd: ayah }, "tracking");
  const voice = createVoiceActivity();
  let endedMs = null;
  for (let i = 0; i < pcm.length; i += CHUNK) {
    const chunk = pcm.subarray(i, i + CHUNK);
    engine.feed(chunk);
    await engine.idle();
    t = Math.round(((i + chunk.length) / SR) * 1000);
    voice.push(chunk);
    if (shouldEndTake(state.ayahs[ayah], voice.silentMs(), voice.heardVoice())) {
      endedMs = t;
      if (stopAtEnd) break;
    }
  }
  const flushStart = performance.now();
  await engine.stop();
  const flushMs = Math.round(performance.now() - flushStart);
  unsubscribe();
  const a = state.ayahs[ayah];
  return {
    key,
    words: a.states,
    reasons: a.reasons,
    alignment: alignment != null,
    firstHeardMs,
    endedMs,
    afterLastSoundMs: endedMs != null && lastSoundMs != null ? endedMs - lastSoundMs : null,
    flushMs,
    extras: a.extras,
  };
}

/** Count of each value: `{ value: n }`. */
function tally(values) {
  const counts = {};
  for (const v of values) counts[v] = (counts[v] ?? 0) + 1;
  return counts;
}

const kind = (s) =>
  s === "matched" || s === "corrected"
    ? "heard"
    : s === "confirmedMismatch"
      ? "flagged"
      : s === "uncertain"
        ? "unsure"
        : "notReached";

// ── 1. Correct recitation + end of the ayah ────────────────────────────────────
const correct = [];
for (const { reciter, key } of correctSet) {
  const { pcm, segments } = await recitation(reciter, key);
  const ayahWords = await studyWords(key);
  const lastSoundMs = segments.length ? segments[segments.length - 1].end : null;
  const r = await runTake({ key, pcm: concat([pcm, roomTone(6000)]), ayahWords, lastSoundMs });
  const counts = tally(r.words.map(kind));
  correct.push({ ...r, reciter, counts });
  console.log(
    `correct ${reciter}/${key}`,
    JSON.stringify(counts),
    `first ${r.firstHeardMs} ended +${r.afterLastSoundMs}`,
  );
}

// ── 2. Mistake clips ───────────────────────────────────────────────────────────
const mistakes = [];
for (const [reciter, key] of mistakeKeys) {
  const { pcm, segments } = await recitation(reciter, key);
  const ayahWords = await studyWords(key);
  const totalMs = (pcm.length / SR) * 1000;
  const n = segments.length;
  if (n < 5) continue;
  const tone = roomTone(6000);
  const study = (w) => w - 1; // Quran.com segment words are the study words (1-based).
  const positions = [
    ...new Set([Math.round(n / 4), Math.round(n / 2), Math.round((3 * n) / 4)]),
  ].filter((w) => w > 1 && w < n);
  const [donorReciter, donorKey] = donors[reciter];
  const donor = await recitation(donorReciter, donorKey);
  const donorWords = await studyWords(donorKey);
  const clips = [{ kind: "untouched", targets: [], audio: pcm }];
  for (const w of positions) {
    const range = wordRange(segments, w, totalMs);
    if (!range) continue;
    clips.push({
      kind: "cut",
      targets: [study(w)],
      audio: concat([pcm.subarray(0, at(range[0])), pcm.subarray(at(range[1]))]),
    });
    // A donor word of similar length whose letters differ (not the same word in another case).
    const want = range[1] - range[0];
    const target = skeleton(ayahWords[w - 1] ?? "");
    const pick = donor.segments
      .map((s) => ({ s, len: s.end - s.start, text: skeleton(donorWords[s.word - 1] ?? "") }))
      .filter(({ text }) => text.length >= 2 && text !== target)
      .sort((a, b) => Math.abs(a.len - want) - Math.abs(b.len - want))[0];
    if (pick) {
      const inserted = donor.pcm.subarray(at(pick.s.start), at(pick.s.end));
      clips.push({
        kind: "replaced",
        targets: [study(w)],
        audio: concat([pcm.subarray(0, at(range[0])), inserted, pcm.subarray(at(range[1]))]),
      });
    }
  }
  const last = segments[n - 1];
  clips.push({
    kind: "lastUnsaid",
    targets: [study(last.word)],
    audio: pcm.subarray(0, at(last.start)),
  });
  const half = Math.ceil(n / 2) + 1;
  const halfSeg = segments.find((s) => s.word === half);
  if (halfSeg) {
    clips.push({
      kind: "halfWay",
      targets: Array.from({ length: n - half + 1 }, (_, k) => study(half + k)),
      audio: pcm.subarray(0, at(halfSeg.start)),
    });
  }
  for (const clip of clips) {
    const r = await runTake({
      key,
      pcm: concat([clip.audio, tone]),
      ayahWords,
      lastSoundMs: null,
      stopAtEnd: true,
    });
    const targets = new Set(clip.targets);
    const target = { heard: 0, flagged: 0, unsure: 0, notReached: 0 };
    const other = { heard: 0, flagged: 0, unsure: 0, notReached: 0 };
    r.words.forEach((s, i) => {
      (targets.has(i) ? target : other)[kind(s)]++;
    });
    mistakes.push({
      reciter,
      key,
      kind: clip.kind,
      targets: clip.targets,
      target,
      other,
      reasons: r.reasons,
      extras: r.extras,
    });
    console.log(
      `${clip.kind.padEnd(10)} ${reciter}/${key} target ${JSON.stringify(target)} other ${JSON.stringify(other)}`,
    );
  }
}

// ── 3. One-word ayahs (disconnected letters), beyond the 44 above ──────────────
const oneWord = [];
for (const key of QUICK ? [] : ["3:1", "20:1", "26:1", "40:1", "44:1", "45:1"]) {
  const { pcm, segments } = await recitation(ALAFASY, key);
  const ayahWords = await studyWords(key);
  const lastSoundMs = segments.length ? segments[segments.length - 1].end : null;
  const r = await runTake({ key, pcm: concat([pcm, roomTone(6000)]), ayahWords, lastSoundMs });
  oneWord.push({
    key,
    words: r.words.length,
    heard: r.words.filter((x) => kind(x) === "heard").length,
    endedMs: r.endedMs,
  });
  console.log(`oneWord ${key}`, JSON.stringify(oneWord.at(-1)));
}

// ── Summary ────────────────────────────────────────────────────────────────────
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const ended = correct.filter((r) => r.endedMs != null);
const summary = {
  engine: { tilawaCore: tilawa.SDK_VERSION, model: TILAWA_V3_MODEL_ID, version: spec.version },
  oneWord,
  correct: {
    ayahs: correct.length,
    neverTrackedAyahs: correct
      .filter((r) => !r.words.some((x) => kind(x) === "heard"))
      .map((r) => r.key),
    words: sum(correct, (r) => r.words.length),
    liveFeedback: correct.filter((r) => r.firstHeardMs != null).length,
    neverTracked: correct.filter((r) => !r.words.some((s) => kind(s) === "heard")).length,
    flaggedWords: sum(correct, (r) => r.counts.flagged ?? 0),
    unsureWords: sum(correct, (r) => r.counts.unsure ?? 0),
    notReachedWords: sum(correct, (r) => r.counts.notReached ?? 0),
    flaggedAyahs: correct.filter((r) => r.counts.flagged).map((r) => r.key),
    unsureAyahs: correct.filter((r) => r.counts.unsure).map((r) => r.key),
    firstHeardMsMedian: median(correct.map((r) => r.firstHeardMs).filter((x) => x != null)),
    endedByItself: ended.length,
    endedBeforeLastSound: ended.filter((r) => r.afterLastSoundMs < 0).length,
    afterLastSoundMsMedian: median(ended.map((r) => r.afterLastSoundMs)),
    afterLastSoundMsMax: ended.length ? Math.max(...ended.map((r) => r.afterLastSoundMs)) : null,
    flushMsMedian: median(correct.map((r) => r.flushMs)),
    flushMsMax: Math.max(...correct.map((r) => r.flushMs)),
  },
  mistakes: Object.fromEntries(
    ["cut", "replaced", "lastUnsaid", "halfWay", "untouched"].map((k) => {
      const list = mistakes.filter((m) => m.kind === k);
      return [
        k,
        {
          clips: list.length,
          targetWords: sum(list, (m) => m.targets.length),
          targetNotHeard: sum(
            list,
            (m) => m.target.flagged + m.target.unsure + m.target.notReached,
          ),
          targetFlagged: sum(list, (m) => m.target.flagged),
          targetUnsure: sum(list, (m) => m.target.unsure),
          targetNotReached: sum(list, (m) => m.target.notReached),
          clipsTargetNotHeard: list.filter((m) => m.targets.length && m.target.heard === 0).length,
          clipsTargetFlagged: list.filter((m) => m.target.flagged > 0).length,
          otherWords: sum(list, (m) => Object.values(m.other).reduce((a, b) => a + b, 0)),
          otherHeard: sum(list, (m) => m.other.heard),
          otherFlagged: sum(list, (m) => m.other.flagged),
          otherUnsure: sum(list, (m) => m.other.unsure),
          otherNotReached: sum(list, (m) => m.other.notReached),
          cleanClips: list.filter((m) => m.other.flagged === 0 && m.target.flagged === 0).length,
        },
      ];
    }),
  ),
};
writeFileSync(
  join(cacheDir, "results.json"),
  JSON.stringify({ summary, correct, mistakes }, null, 2),
);
console.log(JSON.stringify(summary, null, 2));

// ── Fixtures: raw schema-v1 events from the same engine build ──────────────────
if (args.has("--fixtures")) {
  const tier = tilawa.MODEL_REGISTRY.tiers.find((t) => t.id === TILAWA_V3_MODEL_ID);
  const backend = await tilawa.ortBackend(ort, new Uint8Array(modelBytes), "onnxruntime-web", {
    executionProviders: ["wasm"],
  });
  const raw = tilawa.createEngine({
    reference: tilawa.loadReferenceIndex(reference),
    model: { manifest: tier.manifest, backend, supported: tier.supported },
  });
  const strip = (e) => {
    const { trace, ...rest } = e;
    return rest;
  };
  async function record(session, audio) {
    const events = [];
    session.subscribe((e) => events.push(strip(e)));
    for (let i = 0; i < audio.length; i += CHUNK)
      void session.pushAudio(audio.subarray(i, i + CHUNK), SR);
    await session.end();
    return events;
  }
  const take = async (reciter, key, edit) => {
    const [surah, ayah] = key.split(":").map(Number);
    const { pcm, segments } = await recitation(reciter, key);
    const audio = concat([edit ? edit(pcm, segments) : pcm, roomTone(1500)]);
    return record(raw.startMemorization({ surah, fromAyah: ayah, toAyah: ayah }), audio);
  };
  const cut = (w) => (pcm, segments) => {
    const r = wordRange(segments, w, (pcm.length / SR) * 1000);
    return concat([pcm.subarray(0, at(r[0])), pcm.subarray(at(r[1]))]);
  };
  const replace = (w) => (pcm, segments) => {
    const r = wordRange(segments, w, (pcm.length / SR) * 1000);
    // The opening word of 2:255 (Husary) in place of the ayah's word.
    return concat([pcm.subarray(0, at(r[0])), donorWord, pcm.subarray(at(r[1]))]);
  };
  const donorRec = await recitation(HUSARY, "2:255");
  const donorWord = donorRec.pcm.subarray(
    at(donorRec.segments[0].start),
    at(donorRec.segments[0].end),
  );
  const fatiha = await Promise.all(
    ["1:1", "1:2", "1:3", "1:4", "1:5", "1:6", "1:7"].map((k) => recitation(ALAFASY, k)),
  );
  const fixtures = {
    source: `Recorded from @tilawa/core ${tilawa.SDK_VERSION} + ${TILAWA_V3_MODEL_ID}@1 + ref-v3 (createEngine, default policy), onnxruntime-web wasm in Node, Quran.com Alafasy (7) / Husary (6) audio, by scripts/quran-practice-listener-eval.mjs --fixtures. Event payloads only (\`trace\` dropped).`,
    takeCorrect_1_2: await take(ALAFASY, "1:2"),
    takeCorrect_2_255: await take(ALAFASY, "2:255"),
    takeWordCut_24_35_w12: await take(ALAFASY, "24:35", cut(12)),
    takeWordReplaced_3_8_w4: await take(ALAFASY, "3:8", replace(4)),
    takeLastWordUnsaid_112_1: await take(ALAFASY, "112:1", (pcm, segments) =>
      pcm.subarray(0, at(segments[segments.length - 1].start)),
    ),
    freeFatiha: await record(
      raw.startFreeRecitation(),
      concat([...fatiha.map((f) => f.pcm), roomTone(1500)]),
    ),
    freeSkippedAyah3: await record(
      raw.startFreeRecitation(),
      concat([...fatiha.filter((_, i) => i !== 2 && i < 5).map((f) => f.pcm), roomTone(1500)]),
    ),
  };
  const out = join(srcRoot, "lib", "quran-companion", "__fixtures__", "tilawa-v1-events.json");
  writeFileSync(out, `${JSON.stringify(fixtures)}\n`);
  for (const [k, v] of Object.entries(fixtures)) {
    if (Array.isArray(v)) {
      const c = tally(v.map((e) => `${e.type}${e.state ? `:${e.state}` : ""}`));
      console.log("fixture", k, JSON.stringify(c));
    }
  }
  await backend.release();
}

await engine.dispose();
