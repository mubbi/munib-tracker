import {
  coalesceMarkCurrentCommands,
  drainCommandQueue,
  enqueueCommand,
  MARK_CURRENT_COALESCE_WINDOW_MS,
  parseCommandQueue,
  serializeCommandQueue,
} from "@/lib/external-commands/queue";
import type { ExternalCommand } from "@/lib/external-commands/types";

describe("external command queue", () => {
  it("round-trips enqueue and drain", () => {
    let queue = parseCommandQueue(null);
    queue = enqueueCommand(queue, { type: "mark-current-obligatory", source: "siri" });
    queue = enqueueCommand(queue, {
      type: "mark-prayer",
      prayerId: "fajr",
      date: "2026-07-20",
      source: "notification",
    });

    const raw = serializeCommandQueue(queue);
    const parsed = parseCommandQueue(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.type).toBe("mark-current-obligatory");

    const { commands, remaining } = drainCommandQueue(parsed);
    expect(commands).toHaveLength(2);
    expect(remaining).toHaveLength(0);
  });
});

describe("coalesceMarkCurrentCommands", () => {
  it("keeps only the first mark-current-obligatory in a batch", () => {
    const commands: ExternalCommand[] = [
      { type: "mark-current-obligatory", source: "deeplink" },
      { type: "mark-current-obligatory", source: "assistant" },
      {
        type: "mark-prayer",
        prayerId: "fajr",
        date: "2026-07-20",
        source: "notification",
      },
      { type: "mark-current-obligatory", source: "widget" },
    ];

    expect(coalesceMarkCurrentCommands(commands)).toEqual([
      { type: "mark-current-obligatory", source: "deeplink" },
      {
        type: "mark-prayer",
        prayerId: "fajr",
        date: "2026-07-20",
        source: "notification",
      },
    ]);
  });

  describe("with native enqueuedAt stamps", () => {
    const T = Date.UTC(2026, 6, 20, 20, 55);
    const at = (offsetMs: number, source: "widget" | "siri" = "widget"): ExternalCommand => ({
      type: "mark-current-obligatory",
      source,
      enqueuedAt: T + offsetMs,
    });

    it("merges taps within 60 seconds (one tap delivered twice)", () => {
      expect(coalesceMarkCurrentCommands([at(0), at(59_000, "siri"), at(60_000)])).toEqual([at(0)]);
    });

    it("keeps taps further apart: each is its own Salah", () => {
      const later = at(MARK_CURRENT_COALESCE_WINDOW_MS + 1);
      const nextMorning = at(9.5 * 60 * 60_000);
      expect(coalesceMarkCurrentCommands([at(0), later, nextMorning])).toEqual([
        at(0),
        later,
        nextMorning,
      ]);
    });

    it("merges against any kept tap, in either order", () => {
      expect(coalesceMarkCurrentCommands([at(120_000), at(0), at(30_000)])).toEqual([
        at(120_000),
        at(0),
      ]);
    });

    it("merges as before when either side has no stamp (older native build)", () => {
      const legacy: ExternalCommand = { type: "mark-current-obligatory", source: "deeplink" };
      expect(coalesceMarkCurrentCommands([legacy, at(0)])).toEqual([legacy]);
      expect(coalesceMarkCurrentCommands([at(0), legacy])).toEqual([at(0)]);
      expect(
        coalesceMarkCurrentCommands([{ ...legacy, enqueuedAt: Number.NaN }, at(5 * 60 * 60_000)]),
      ).toHaveLength(1);
    });

    it("never merges named marks", () => {
      const named: ExternalCommand = {
        type: "mark-prayer",
        prayerId: "isha",
        date: "2026-07-20",
        enqueuedAt: T,
      };
      expect(coalesceMarkCurrentCommands([named, named, at(0)])).toEqual([named, named, at(0)]);
    });
  });

  it("leaves non-mark-current commands untouched", () => {
    const commands: ExternalCommand[] = [
      { type: "open-route", href: "/tracker", source: "siri" },
      {
        type: "mark-prayer",
        prayerId: "dhuhr",
        date: "2026-07-20",
        source: "notification",
      },
    ];
    expect(coalesceMarkCurrentCommands(commands)).toEqual(commands);
  });
});

describe("external command queue — validation and limits", () => {
  it.each([
    ["blank", "  "],
    ["not an array", JSON.stringify({ id: "a" })],
    ["corrupt JSON", "[{"],
  ])("parses %s input as an empty queue", (_name, raw) => {
    expect(parseCommandQueue(raw)).toEqual([]);
  });

  it("keeps only well-formed queued commands", () => {
    const good = { id: "1", enqueuedAt: "t", type: "mark-prayer", prayerId: "asr", date: "d" };
    const raw = JSON.stringify([
      null,
      "string",
      { enqueuedAt: "t", type: "mark-current-obligatory" },
      { id: "2", type: "mark-current-obligatory" },
      { id: "3", enqueuedAt: "t", type: "mark-prayer", prayerId: "asr" },
      { id: "4", enqueuedAt: "t", type: "mark-prayer", date: "d" },
      { id: "5", enqueuedAt: "t", type: "unknown" },
      good,
    ]);
    expect(parseCommandQueue(raw)).toEqual([good]);
  });

  it("caps the queue at the newest 32 entries", () => {
    let queue = parseCommandQueue(null);
    for (let i = 0; i < 33; i += 1) {
      queue = enqueueCommand(queue, {
        type: "mark-prayer",
        prayerId: "fajr",
        date: `2026-07-${String(i).padStart(2, "0")}`,
        source: "notification",
      } as ExternalCommand);
    }
    expect(queue).toHaveLength(32);
    expect(queue[0]).toMatchObject({ date: "2026-07-01" });
    expect(queue[31]).toMatchObject({ date: "2026-07-32" });
  });

  it("drains an empty queue to nothing", () => {
    expect(drainCommandQueue([])).toEqual({ commands: [], remaining: [] });
  });
});
