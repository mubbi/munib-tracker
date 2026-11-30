import { renderHook } from "@testing-library/react-native";

import i18n from "@/i18n";
import { formatDualCalendarDate } from "@/lib/calendar-format";
import { DEFAULT_LOCATION } from "@/lib/location";
import { tromsoWith } from "@/test-support/fixtures/high-latitude";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

import { useHomeHero } from "./use-home-hero";

jest.mock("@/hooks/use-now", () => ({ useNow: () => mockClock.now }));
jest.mock("@/stores/location-store", () => ({
  useLocation: () => mockClock.location,
  useLocationStatus: () => mockClock.status,
}));

const mockNextScheduleEntry = jest.fn();
jest.mock("@/lib/prayer-times", () => {
  const actual = jest.requireActual("@/lib/prayer-times");
  return { ...actual, nextScheduleEntry: (...args: unknown[]) => mockNextScheduleEntry(...args) };
});
const realNextScheduleEntry = (
  jest.requireActual("@/lib/prayer-times") as typeof import("@/lib/prayer-times")
).nextScheduleEntry;

const LONDON = buildStoredLocation({ timeZone: "Europe/London" });

const mockClock: {
  now: Date;
  location: typeof LONDON;
  status: string;
} = { now: new Date(), location: LONDON, status: "ready" };

async function hero(nowIso: string, overrides: Partial<typeof mockClock> = {}) {
  Object.assign(mockClock, { now: new Date(nowIso), location: LONDON, status: "ready" }, overrides);
  const { result } = await renderHook(() => useHomeHero());
  return result.current;
}

/** Epoch ms of Dhuhr in London on 2026-06-21. */
async function dhuhrAtMs(): Promise<number> {
  const h = await hero("2026-06-21T06:00:00Z");
  return h.schedule.find((item) => item.id === "dhuhr")?.atMs ?? 0;
}

beforeEach(() => {
  mockNextScheduleEntry.mockImplementation(realNextScheduleEntry);
  return setPreferences({ timeFormat: "24" });
});
afterEach(resetPreferences);

describe("useHomeHero", () => {
  it("describes the day for the saved location", async () => {
    const h = await hero("2026-06-21T10:00:00Z");
    expect(h.location).toBe(LONDON.label);
    expect(h.prayers.length).toBeGreaterThan(0);
    expect(h.prayers[0].name).toBe(i18n.t("prayers.fajr"));
    expect(h.schedule.length).toBeGreaterThan(h.prayers.length);
    expect(h.southernHemisphere).toBe(false);
    expect(h.currentTime).toMatch(/\d{1,2}:\d{2}/);
    expect(h.dayProgress).toBeGreaterThanOrEqual(0);
    expect(h.dayProgress).toBeLessThanOrEqual(1);
    expect(h.nextScheduleId).not.toBeNull();
    expect(h.nextIn).toMatch(/\d/);
  });

  it("counts down in hours when the next Salah is an hour or more away", async () => {
    const h = await hero(new Date((await dhuhrAtMs()) - 90 * 60_000).toISOString());
    expect(h.countdown).toBe(
      i18n.t("hero.nextPrayerAwayHours", { prayer: i18n.t("prayers.dhuhr"), hours: 1, min: 30 }),
    );
  });

  it("counts down in minutes when the next Salah is close", async () => {
    const h = await hero(new Date((await dhuhrAtMs()) - 10 * 60_000).toISOString());
    expect(h.countdown).toBe(
      i18n.t("hero.nextPrayerAway", { prayer: i18n.t("prayers.dhuhr"), min: 10 }),
    );
  });

  it("shows a locating message while the first fix is pending", async () => {
    const h = await hero("2026-06-21T10:00:00Z", {
      location: { ...LONDON, updatedAt: undefined },
      status: "loading",
    });
    expect(h.countdown).toBe(i18n.t("hero.locating"));
  });

  it("keeps counting down while refreshing an existing fix", async () => {
    const h = await hero(new Date((await dhuhrAtMs()) - 10 * 60_000).toISOString(), {
      status: "loading",
    });
    expect(h.countdown).not.toBe(i18n.t("hero.locating"));
  });

  it("labels the default location and mirrors the moon south of the equator", async () => {
    const h = await hero("2026-06-21T10:00:00Z", {
      location: { ...DEFAULT_LOCATION, latitude: -33.87, longitude: 151.21, source: "default" },
    });
    expect(h.location).toBe(i18n.t("location.defaultLabel"));
    expect(h.southernHemisphere).toBe(true);
  });

  it("marks flexible schedule entries with the any-time label", async () => {
    const h = await hero("2026-06-21T10:00:00Z");
    const flexible = h.schedule.filter((item) => item.atMs == null);
    for (const item of flexible) expect(item.time).toBe(i18n.t("home.scheduleAnyTime"));
  });

  it("labels preferred-time hints as differing by school with no madhhab", async () => {
    await setPreferences({ timeFormat: "24", madhhab: null });
    const h = await hero("2026-06-21T10:00:00Z");
    const fajr = h.schedule.find((item) => item.id === "fajr");
    expect(fajr?.preferred).toBe(i18n.t("prayerWindow.preferred.allViews"));
    expect(h.schedule.find((item) => item.id === "dhuhr")?.preferred).toBeUndefined();
  });

  it("shows the school's preferred band once a madhhab is chosen", async () => {
    await setPreferences({ timeFormat: "24", madhhab: "hanafi" });
    const h = await hero("2026-06-21T10:00:00Z");
    const fajr = h.schedule.find((item) => item.id === "fajr");
    expect(fajr?.preferred).not.toBe(i18n.t("prayerWindow.preferred.allViews"));
    expect(fajr?.preferred).toContain(i18n.t("fiqh.school.hanafi"));
    expect(fajr?.preferred).toMatch(/\d{2}:\d{2}/);
  });

  it("falls back to the next Salah countdown when no schedule entry is ahead", async () => {
    mockNextScheduleEntry.mockReturnValue(undefined);
    const dhuhr = await dhuhrAtMs();
    const h = await hero(new Date(dhuhr - 10 * 60_000).toISOString());

    expect(h.nextScheduleId).toBeNull();
    expect(h.nextIn).toBe(i18n.t("hero.nextIn", { time: i18n.t("duration.minutes", { min: 10 }) }));
  });

  it("formats the dates in English when i18next has no language yet", async () => {
    const original = i18n.language;
    Object.defineProperty(i18n, "language", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    try {
      const h = await hero("2026-06-21T10:00:00Z");
      expect(h.displayDates).toEqual(
        formatDualCalendarDate(new Date("2026-06-21T10:00:00Z"), "hijri", "en", LONDON.timeZone),
      );
    } finally {
      Object.defineProperty(i18n, "language", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });
});

describe("useHomeHero in polar regions", () => {
  const byName = (h: Awaited<ReturnType<typeof hero>>) =>
    Object.fromEntries(h.prayers.map((p) => [p.name, p]));

  it("flags estimated times (not the place's own Dhuhr) and keeps the real midnight-sun sky", async () => {
    const h = await hero("2026-06-19T11:30:00Z", { location: tromsoWith("latitude45") });
    const prayers = byName(h);
    for (const id of ["fajr", "sunrise", "asr", "maghrib", "isha"]) {
      expect({ id, estimated: prayers[i18n.t(`prayers.${id}`)]?.estimated }).toEqual({
        id,
        estimated: true,
      });
    }
    expect(prayers[i18n.t("prayers.dhuhr")]?.estimated).toBeUndefined();
    expect(h.prayers.every((p) => /^\d{1,2}:\d{2}$/.test(p.time))).toBe(true);

    const schedule = Object.fromEntries(h.schedule.map((item) => [item.id, item]));
    expect(schedule.asr?.estimated).toBe(true);
    expect(schedule.witr?.estimated).toBe(true);
    expect(schedule.dhuhr?.estimated).toBeUndefined();
    expect(schedule.tahiyyatul_masjid?.estimated).toBeUndefined();
    // The sky follows the real sun: it is up, whatever the estimated Maghrib says.
    expect(h.celestial.body).toBe("sun");
    const late = await hero("2026-06-19T21:30:00Z", { location: tromsoWith("latitude45") });
    expect(late.celestial.body).toBe("sun");
  });

  it("flags nothing with no estimate, at a normal place, or on a normal day", async () => {
    const none = await hero("2026-06-19T11:30:00Z", { location: tromsoWith("unavailable") });
    expect(none.prayers.some((p) => p.estimated)).toBe(false);
    expect(none.schedule.some((item) => item.estimated)).toBe(false);

    const london = await hero("2026-06-21T10:00:00Z");
    expect(london.prayers.some((p) => p.estimated)).toBe(false);

    const spring = await hero("2026-03-20T11:30:00Z", { location: tromsoWith("latitude45") });
    expect(spring.schedule.some((item) => item.estimated)).toBe(false);
  });
});
