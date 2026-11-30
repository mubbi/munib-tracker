import { describe, expect, it } from "vitest";
import {
  createPrefsSummarizer,
  createSessionSummarizer,
  summarizePrefs,
  summarizeSessions,
} from "./quran-practice-stats";

const NOW = new Date("2026-11-20T12:00:00.000Z");

function blob(value: Record<string, unknown>): string {
  return JSON.stringify({ value });
}

const SESSION_BLOBS = [
  blob({
    schemaVersion: 1,
    items: [
      {
        id: "a",
        mode: "check",
        surah: 1,
        ayahStart: 1,
        ayahEnd: 7,
        endedAt: "2026-11-19T09:00:00.000Z",
        durationMs: 300_000,
        engine: "tilawa-zipformer",
        matched: 10,
        uncertain: 2,
      },
      {
        id: "b",
        mode: "follow",
        surah: 2,
        ayahStart: 1,
        ayahEnd: 5,
        endedAt: "2026-10-01T09:00:00.000Z",
        durationMs: 60_000,
        engine: "none",
      },
    ],
  }),
  "not json",
  blob({
    schemaVersion: 1,
    items: [
      {
        id: "c",
        mode: "check",
        surah: 1,
        ayahStart: 2,
        ayahEnd: 3,
        endedAt: "2026-11-18T09:00:00.000Z",
        durationMs: 120_000,
        engine: "none",
      },
    ],
  }),
];

describe("incremental practice summarizers (streamed page by page)", () => {
  it("give the same session stats as summarising every blob at once", () => {
    const streamed = createSessionSummarizer(NOW);
    // Feed in two "pages", as the keyset query does.
    for (const page of [SESSION_BLOBS.slice(0, 2), SESSION_BLOBS.slice(2)]) {
      for (const data of page) streamed.add(data);
    }
    expect(streamed.result()).toEqual(summarizeSessions(SESSION_BLOBS, NOW));
  });

  it("give the same preference mix as summarising every blob at once", () => {
    const blobs = [
      blob({ schemaVersion: 1, defaultMode: "follow", revisionReminder: true }),
      blob({ schemaVersion: 1, defaultMode: "check", wifiOnlyDownload: false }),
    ];
    const streamed = createPrefsSummarizer();
    for (const data of blobs) streamed.add(data);
    expect(streamed.result()).toEqual(summarizePrefs(blobs));
  });
});
