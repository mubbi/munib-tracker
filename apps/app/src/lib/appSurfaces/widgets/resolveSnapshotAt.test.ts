import {
  resolveSnapshotAt,
  widgetRefreshBoundaries,
} from "@/lib/appSurfaces/widgets/resolveSnapshotAt";
import type { WidgetScheduleRow } from "@/lib/appSurfaces/widgets/types";
import { buildWidgetSnapshot } from "@/test-support/fixtures/widgets";

const at = (hhmm: string, date = "2026-07-03") => new Date(`${date}T${hhmm}:00`);

function row(
  id: string,
  hhmm: string,
  status: WidgetScheduleRow["status"] = "pending",
  date = "2026-07-03",
): WidgetScheduleRow {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    time: hhmm,
    status,
    statusLabel: status,
    atMs: at(hhmm, date).getTime(),
  };
}

const TODAY = [
  row("fajr", "04:00", "completed"),
  row("dhuhr", "13:00", "completed"),
  row("asr", "16:30", "active"),
  row("maghrib", "20:00"),
  row("isha", "21:30"),
];
const TOMORROW = [
  row("fajr", "04:01", "pending", "2026-07-04"),
  row("dhuhr", "13:00", "pending", "2026-07-04"),
  row("asr", "16:30", "pending", "2026-07-04"),
  row("maghrib", "20:00", "pending", "2026-07-04"),
  row("isha", "21:30", "pending", "2026-07-04"),
];

/** Snapshot written at 15:00 (Asr next). */
function snapshot() {
  return buildWidgetSnapshot({
    date: "2026-07-03",
    nextPrayer: {
      prayerId: "asr",
      prayerName: "Asr",
      prayerTime: "16:30",
      targetTimeMs: at("16:30").getTime(),
      minutesUntil: 90,
      countdownLabel: "in 1h 30m",
      displayDate: "Fri 3 Jul",
    },
    schedule: {
      rows: TODAY,
      tomorrowDate: "2026-07-04",
      tomorrowRows: TOMORROW,
    },
    progress: { completed: 2, total: 5, progressLabel: "2/5", resetDetail: "0 of 5 today" },
    hijriDate: {
      hijriDate: "17 Muharram",
      tomorrow: {
        summary: "18 Muharram",
        lockScreenLine: "18 Muharram",
        lockScreenDetail: "4 July",
        accessibilityLabel: "Saturday",
        hijriDate: "18 Muharram",
        gregorianDate: "4 July",
        weekday: "Saturday",
      },
    },
  });
}

const t = (_key: string, fallback: string, options?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name] ?? ""));

describe("resolveSnapshotAt", () => {
  it("only moves the countdown while the synced next Salah is still ahead", () => {
    const resolved = resolveSnapshotAt(snapshot(), at("16:00"), { t });
    expect(resolved.nextPrayer.prayerId).toBe("asr");
    expect(resolved.nextPrayer.minutesUntil).toBe(30);
    expect(resolved.nextPrayer.countdownLabel).toBe("in 30m");
  });

  it("moves to the following Salah once the Adhan has passed", () => {
    const resolved = resolveSnapshotAt(snapshot(), at("16:31"), { t });
    expect(resolved.nextPrayer.prayerId).toBe("maghrib");
    expect(resolved.nextPrayer.targetTimeMs).toBe(at("20:00").getTime());
    expect(resolved.nextPrayer.followingName).toBe("Isha");
    expect(resolved.nextPrayer.currentPrayerId).toBe("asr");
    expect(resolved.schedule.rows.find((r) => r.id === "maghrib")?.status).toBe("active");
    expect(resolved.schedule.rows.find((r) => r.id === "asr")?.status).toBe("pending");
  });

  it("points at tomorrow's Fajr after Isha", () => {
    const resolved = resolveSnapshotAt(snapshot(), at("22:00"), { t });
    expect(resolved.nextPrayer.prayerId).toBe("fajr");
    expect(resolved.nextPrayer.targetTimeMs).toBe(TOMORROW[0].atMs);
  });

  it("never marks today's unmarked Fajr as next when tomorrow's Fajr is next", () => {
    const base = snapshot();
    const unprayedFajr = {
      ...base,
      schedule: {
        ...base.schedule,
        rows: base.schedule.rows.map((r) =>
          r.id === "fajr" ? { ...r, status: "pending" as const } : r,
        ),
      },
    };
    const resolved = resolveSnapshotAt(unprayedFajr, at("22:00"), { t });
    expect(resolved.schedule.rows.find((r) => r.id === "fajr")?.status).toBe("pending");
    expect(resolved.schedule.rows.some((r) => r.status === "active")).toBe(false);
  });

  it("clears the running Salah on a days-old snapshot so no Mark is offered", () => {
    const resolved = resolveSnapshotAt(snapshot(), at("17:00", "2026-07-06"));
    expect(resolved.nextPrayer.currentPrayerId).toBe("");
  });

  it("rolls over to tomorrow's times and a fresh 0/5 after midnight", () => {
    const resolved = resolveSnapshotAt(snapshot(), at("00:30", "2026-07-04"));
    expect(resolved.schedule.rows.map((r) => r.atMs)).toEqual(TOMORROW.map((r) => r.atMs));
    expect(resolved.schedule.rows.every((r) => r.status !== "completed")).toBe(true);
    expect(resolved.progress.progressLabel).toBe("0/5");
    expect(resolved.progress.lockScreenDetail).toBe("0 of 5 today");
    expect(resolved.hijriDate.hijriDate).toBe("18 Muharram");
    expect(resolved.nextPrayer.prayerId).toBe("fajr");
  });

  it("leaves a snapshot two or more days old alone", () => {
    const stale = snapshot();
    const resolved = resolveSnapshotAt(stale, at("12:00", "2026-07-06"));
    expect(resolved.schedule.rows).toBe(stale.schedule.rows);
  });

  it("shows queued marks as done straight away", () => {
    const named = resolveSnapshotAt(snapshot(), at("17:00"), {
      pending: [{ type: "mark-prayer", prayerId: "asr", date: "2026-07-03" }],
      t,
    });
    expect(named.schedule.rows.find((r) => r.id === "asr")?.status).toBe("completed");
    expect(named.progress.progressLabel).toBe("3/5");

    const current = resolveSnapshotAt(snapshot(), at("17:00"), {
      pending: [{ type: "mark-current-obligatory" }],
    });
    expect(current.schedule.rows.find((r) => r.id === "asr")?.status).toBe("completed");
    // The next Salah is never marked by "mark current".
    expect(current.schedule.rows.find((r) => r.id === "maghrib")?.status).toBe("active");
  });

  it("ignores a named mark for another day", () => {
    const resolved = resolveSnapshotAt(snapshot(), at("17:00"), {
      pending: [{ type: "mark-prayer", prayerId: "asr", date: "2026-07-02" }],
    });
    expect(resolved.progress.progressLabel).toBe("2/5");
  });
});

describe("widgetRefreshBoundaries", () => {
  it("lists upcoming Adhan instants and midnight, soonest first", () => {
    const boundaries = widgetRefreshBoundaries(snapshot(), at("19:00"), 4);
    expect(boundaries).toEqual([
      at("20:00").getTime(),
      at("21:30").getTime(),
      new Date("2026-07-04T00:00:30").getTime(),
      TOMORROW[0].atMs,
    ]);
  });
});

describe("resolveSnapshotAt edge cases", () => {
  it("ignores a mark-current command before the day's first Adhan", () => {
    const resolved = resolveSnapshotAt(snapshot(), at("03:00"), {
      pending: [{ type: "mark-current-obligatory" }],
    });
    expect(resolved.schedule.rows.filter((r) => r.status === "completed").map((r) => r.id)).toEqual(
      ["fajr", "dhuhr"],
    );
    expect(resolved.progress.progressLabel).toBe("2/5");
    expect(resolved.nextPrayer.currentPrayerId).toBe("");
  });

  it("keeps each row's synced status label when no localized labels are available", () => {
    const base = snapshot();
    const resolved = resolveSnapshotAt(
      {
        ...base,
        strings: { ...base.strings, statusCompleted: "", statusActive: "", statusPending: "" },
      },
      at("16:31"),
    );
    expect(resolved.schedule.rows.map((r) => [r.id, r.status, r.statusLabel])).toEqual([
      ["fajr", "completed", "completed"],
      ["dhuhr", "completed", "completed"],
      ["asr", "pending", "active"],
      ["maghrib", "active", "pending"],
      ["isha", "pending", "pending"],
    ]);
  });

  it("keeps the lock-screen line and next Salah when nothing is left to come", () => {
    const base = snapshot();
    const noTomorrow = {
      ...base,
      schedule: {
        ...base.schedule,
        tomorrowRows: [],
        lockScreenLine: "Isha",
        lockScreenDetail: "21:30",
      },
    };
    const resolved = resolveSnapshotAt(noTomorrow, at("23:00"));
    expect(resolved.schedule.lockScreenLine).toBe("Isha");
    expect(resolved.schedule.lockScreenDetail).toBe("21:30");
    expect(resolved.schedule.rows.some((r) => r.status === "active")).toBe(false);
    expect(resolved.nextPrayer).toBe(noTomorrow.nextPrayer);
  });

  it("reports 0% progress when the synced total is zero", () => {
    const base = snapshot();
    const resolved = resolveSnapshotAt(
      { ...base, progress: { ...base.progress, completed: 0, total: 0 } },
      at("16:00"),
    );
    expect(resolved.progress.progressLabel).toBe("2/0");
    expect(resolved.progress.progressPercent).toBe(0);
    expect(resolved.progress.lockScreenDetail).toBe("2/0");
  });

  it("keeps the synced display date when rolling over without tomorrow's Hijri date", () => {
    const base = snapshot();
    const resolved = resolveSnapshotAt(
      { ...base, hijriDate: { ...base.hijriDate, tomorrow: undefined } },
      at("00:30", "2026-07-04"),
    );
    expect(resolved.hijriDate.hijriDate).toBe("17 Muharram");
    expect(resolved.nextPrayer.prayerId).toBe("fajr");
    expect(resolved.nextPrayer.displayDate).toBe("Fri 3 Jul");
  });

  it("leaves the following Salah empty when the next one is the last of the day", () => {
    const base = snapshot();
    const resolved = resolveSnapshotAt(
      { ...base, schedule: { ...base.schedule, tomorrowRows: [] } },
      at("20:30"),
    );
    expect(resolved.nextPrayer.prayerId).toBe("isha");
    expect(resolved.nextPrayer.followingName).toBe("");
    expect(resolved.nextPrayer.followingTime).toBe("");
  });
});

describe("widgetRefreshBoundaries edge cases", () => {
  it("includes adhkar window edges and caps the list at eight by default", () => {
    const base = snapshot();
    const set = {
      key: "evening",
      title: "Evening",
      completed: 0,
      total: 3,
      progressLabel: "0/3 done",
      startMs: at("19:30").getTime(),
      endMs: at("20:00").getTime(),
      nextLabel: "Next: Evening at 19:30",
      deepLink: "munib://zikr",
    };
    const boundaries = widgetRefreshBoundaries(
      { ...base, adhkar: { ...base.adhkar, sets: [set] } },
      at("19:00"),
    );
    expect(boundaries).toHaveLength(8);
    expect(boundaries.slice(0, 3)).toEqual([
      at("19:30").getTime(),
      at("20:00").getTime(),
      at("21:30").getTime(),
    ]);
  });
});

describe("resolveSnapshotAt without a schedule", () => {
  it.each([
    ["location is denied", { locationDenied: true }],
    ["there are no rows", { schedule: { rows: [] } }],
  ])("leaves the times alone when %s", (_label, override) => {
    const base = snapshot();
    const input = {
      ...base,
      ...("locationDenied" in override ? override : {}),
      schedule: "schedule" in override ? { ...base.schedule, ...override.schedule } : base.schedule,
    };
    const resolved = resolveSnapshotAt(input, at("16:31"), { t });
    expect(resolved.nextPrayer).toBe(input.nextPrayer);
    expect(resolved.schedule).toBe(input.schedule);
  });

  it("moves the adhkar headline to the set that is due", () => {
    const base = snapshot();
    const set = {
      key: "evening",
      title: "Evening",
      completed: 1,
      total: 3,
      progressLabel: "1/3 done",
      startMs: at("16:00").getTime(),
      endMs: at("20:00").getTime(),
      nextLabel: "Next: Evening at 16:00",
      deepLink: "munib://zikr/session?set=evening",
    };
    const resolved = resolveSnapshotAt(
      { ...base, adhkar: { ...base.adhkar, title: "Adhkar", dueLabel: "Due now", sets: [set] } },
      at("17:00"),
    );
    expect(resolved.adhkar.lockScreenLine).toBe("Evening");
    expect(resolved.adhkar.lockScreenDetail).toBe("1/3 done");
    expect(resolved.adhkar.summary).toBe("Due now");
    expect(resolved.adhkar.deepLink).toBe("munib://zikr/session?set=evening");
  });
});
