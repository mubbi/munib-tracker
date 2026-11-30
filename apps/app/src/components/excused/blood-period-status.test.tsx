import type {
  ExcusedReason,
  MadhhabId,
  ObligatoryPrayer,
  PrayerLog,
} from "@munib-tracker/shared/types";
import { addDays } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { BloodPeriodStatus } from "@/components/excused/blood-period-status";
import { PrayerRepository, PreferencesRepository } from "@/db";
import { toursStore } from "@/stores/tours-store";
import { deferred } from "@/test-support/async";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";

const FARD: ObligatoryPrayer[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
const setDayExcused = jest.fn(async () => {});
const setQazaCounters = jest.fn(async () => {});

async function seedPeriod(start: string, days: number, reason: ExcusedReason) {
  for (let i = 0; i < days; i++) {
    for (const prayerId of FARD) {
      await PrayerRepository.upsertLog(
        buildPrayerLog({
          prayerId,
          date: addDays(start, i),
          status: "pending",
          isExcused: true,
          excusedReason: reason,
        }),
      );
    }
  }
}

async function setup(opts: {
  madhhab: MadhhabId | null;
  today: string;
  active: ExcusedReason | null;
  fiqhCustom?: Record<string, number>;
}) {
  const prefs = { madhhab: opts.madhhab, ...(opts.fiqhCustom && { fiqhCustom: opts.fiqhCustom }) };
  // The theme provider reloads preferences from storage on mount — persist them too.
  await PreferencesRepository.update(prefs);
  await setPreferences(prefs);
  await seedTrackerStore({
    date: opts.today,
    excusedReason: opts.active,
    qazaCounters: [{ prayerId: "fajr", remaining: 3, completed: 1 }],
    setDayExcused,
    setQazaCounters,
  });
  await renderWithTheme(<BloodPeriodStatus />);
}

beforeEach(async () => {
  await AsyncStorage.clear();
  toursStore.setState({ seen: [], isReady: true });
  setDayExcused.mockClear();
  setQazaCounters.mockClear();
});
afterEach(async () => {
  restoreTrackerStore();
  await resetPreferences();
});

describe("BloodPeriodStatus", () => {
  it("Hanafi: day counter against a 10-day maximum", async () => {
    await seedPeriod("2026-11-01", 6, "hayd");
    await setup({ madhhab: "hanafi", today: "2026-11-06", active: "hayd" });
    expect(await screen.findByText("Day 6 of a maximum of 10 (Hanafi)")).toBeTruthy();
  });

  it("Shafi'i: 15-day maximum; nifas uses 60", async () => {
    await seedPeriod("2026-11-01", 6, "nifas");
    await setup({ madhhab: "shafii", today: "2026-11-06", active: "nifas" });
    expect(await screen.findByText("Day 6 of a maximum of 60 (Shafi'i)")).toBeTruthy();
  });

  it("all views: shows the schools' range, never one school's maximum", async () => {
    await seedPeriod("2026-11-01", 6, "hayd");
    await setup({ madhhab: null, today: "2026-11-06", active: "hayd" });
    expect(await screen.findByText("Day 6 · the schools' maximum is 10–15 days")).toBeTruthy();
  });

  it("Hanafi day 11: istihada prompt with a Resume button (no automatic change)", async () => {
    await seedPeriod("2026-11-01", 11, "hayd");
    await setup({ madhhab: "hanafi", today: "2026-11-11", active: "hayd" });
    expect(await screen.findByText(/is istihada in your school/)).toBeTruthy();
    expect(setDayExcused).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Resume Salah"));
    expect(setDayExcused).toHaveBeenCalledWith(null);
  });

  it("Hanafi short period: 'Add 10 to qaza' adds per Salah only on tap", async () => {
    await seedPeriod("2026-11-01", 2, "hayd");
    await setup({ madhhab: "hanafi", today: "2026-11-05", active: null });
    expect(await screen.findByText(/may not count as hayd/)).toBeTruthy();
    expect(setQazaCounters).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Add 10 to Qaza"));
    expect(setQazaCounters).toHaveBeenCalledWith({
      fajr: { remaining: 5, completed: 1 },
      dhuhr: { remaining: 2, completed: 0 },
      asr: { remaining: 2, completed: 0 },
      maghrib: { remaining: 2, completed: 0 },
      isha: { remaining: 2, completed: 0 },
    });
    expect(toursStore.getState().seen).toContain("hayd-short-period:2026-11-01:2026-11-02");
  });

  it("Shafi'i: a 2-day period gets no short-period prompt", async () => {
    await seedPeriod("2026-11-01", 2, "hayd");
    await setup({ madhhab: "shafii", today: "2026-11-05", active: null });
    await act(async () => {});
    expect(screen.queryByText(/may not count as hayd/)).toBeNull();
  });

  it("a dismissed short-period prompt stays hidden", async () => {
    await toursStore.getState().markSeen("hayd-short-period:2026-11-01:2026-11-02");
    await seedPeriod("2026-11-01", 2, "hayd");
    await setup({ madhhab: "hanafi", today: "2026-11-05", active: null });
    await act(async () => {});
    expect(screen.queryByText(/may not count as hayd/)).toBeNull();
  });
});

describe("BloodPeriodStatus — remaining prompt variants", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("labels the counter 'Custom' when the user set their own maximum", async () => {
    await seedPeriod("2026-11-01", 6, "hayd");
    await setup({
      madhhab: "hanafi",
      today: "2026-11-06",
      active: "hayd",
      fiqhCustom: { haydMaxDays: 8 },
    });
    expect(await screen.findByText("Day 6 of a maximum of 8 (Custom)")).toBeTruthy();
  });

  it("all views + nifas: shows the nifas range across schools", async () => {
    await seedPeriod("2026-11-01", 6, "nifas");
    await setup({ madhhab: null, today: "2026-11-06", active: "nifas" });
    expect(await screen.findByText("Day 6 · the schools' maximum is 40–60 days")).toBeTruthy();
  });

  it("nifas beyond a custom maximum: istihada prompt for nifas", async () => {
    await seedPeriod("2026-11-01", 6, "nifas");
    await setup({
      madhhab: "hanafi",
      today: "2026-11-06",
      active: "nifas",
      fiqhCustom: { nifasMaxDays: 5 },
    });
    expect(await screen.findByText("Day 6 of a maximum of 5 (Custom)")).toBeTruthy();
    expect(screen.getByText(/Bleeding after day 5 is istihada in your school/)).toBeTruthy();
    expect(screen.getByText("Resume Salah")).toBeTruthy();
  });

  it("all views beyond the strictest maximum: neutral body plus the comparison note", async () => {
    await seedPeriod("2026-11-01", 11, "hayd");
    await setup({ madhhab: null, today: "2026-11-11", active: "hayd" });
    expect(
      await screen.findByText(/Day 11 is past the maximum in at least one school \(10 days\)/),
    ).toBeTruthy();
    // All views also renders the per-difference comparison (one "All views" badge per note).
    expect(screen.getAllByText("All views").length).toBeGreaterThanOrEqual(2);
  });

  it("Hanafi: a new period before the minimum purity shows the purity info prompt", async () => {
    await seedPeriod("2026-11-01", 5, "hayd");
    await seedPeriod("2026-11-10", 3, "hayd");
    await setup({ madhhab: "hanafi", today: "2026-11-12", active: "hayd" });
    expect(await screen.findByText("Day 3 of a maximum of 10 (Hanafi)")).toBeTruthy();
    expect(
      screen.getByText(
        /Only 4 days of purity since your last period — less than your school's minimum of 15/,
      ),
    ).toBeTruthy();
    // Info only — no action buttons.
    expect(screen.queryByText("Resume Salah")).toBeNull();
    expect(screen.queryByText("Dismiss")).toBeNull();
  });

  it("all views: the purity prompt uses the neutral 13–15 day wording", async () => {
    await seedPeriod("2026-11-01", 5, "hayd");
    await seedPeriod("2026-11-10", 3, "hayd");
    await setup({ madhhab: null, today: "2026-11-12", active: "hayd" });
    expect(
      await screen.findByText(
        /Only 4 days of purity since your last period\. The schools set a minimum of 13–15 days/,
      ),
    ).toBeTruthy();
  });

  it("all views short period: neutral body; Salahs already prayed aren't added", async () => {
    await seedPeriod("2026-11-01", 2, "hayd");
    // Fajr was prayed on both days of the short period.
    for (const date of ["2026-11-01", "2026-11-02"]) {
      await PrayerRepository.upsertLog(
        buildPrayerLog({
          prayerId: "fajr",
          date,
          status: "completed",
          isExcused: true,
          excusedReason: "hayd",
        }),
      );
    }
    await setup({ madhhab: null, today: "2026-11-05", active: null });
    expect(await screen.findByText(/Some schools set a minimum of 3 days/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Add 8 to Qaza"));
    expect(setQazaCounters).toHaveBeenCalledWith({
      dhuhr: { remaining: 2, completed: 0 },
      asr: { remaining: 2, completed: 0 },
      maghrib: { remaining: 2, completed: 0 },
      isha: { remaining: 2, completed: 0 },
    });
    expect(await screen.findByText("Added to your Qaza.")).toBeTruthy();
  });

  it("Dismiss remembers the short-period prompt without touching qaza", async () => {
    await seedPeriod("2026-11-01", 2, "hayd");
    await setup({ madhhab: "hanafi", today: "2026-11-05", active: null });
    expect(await screen.findByText(/may not count as hayd/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Dismiss"));
    expect(toursStore.getState().seen).toContain("hayd-short-period:2026-11-01:2026-11-02");
    expect(setQazaCounters).not.toHaveBeenCalled();
    expect(screen.queryByText(/may not count as hayd/)).toBeNull();
  });

  it("ignores a stale load that finishes after the tracked day changed", async () => {
    const stale = deferred<PrayerLog[]>();
    const getAll = jest
      .spyOn(PrayerRepository, "getAll")
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue([]);
    await setup({ madhhab: "hanafi", today: "2026-11-06", active: "hayd" });
    await seedTrackerStore({ date: "2026-11-07" });
    expect(getAll).toHaveBeenCalledTimes(2);
    const logs = FARD.map((prayerId) =>
      buildPrayerLog({
        prayerId,
        date: "2026-11-06",
        status: "pending",
        isExcused: true,
        excusedReason: "hayd",
      }),
    );
    await act(async () => {
      stale.resolve(logs);
    });
    expect(screen.queryByText(/of a maximum of/)).toBeNull();
  });
});
