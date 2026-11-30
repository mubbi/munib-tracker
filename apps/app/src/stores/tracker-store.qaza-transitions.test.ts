import type { PrayerStatus } from "@munib-tracker/shared/types";
import { addDays, getLocalDateString } from "@munib-tracker/shared/utils";

import { PrayerRepository, QazaRepository } from "@/db";
import { resetTrackerStore } from "@/test-support/store";

import { trackerStore } from "./tracker-store";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

/**
 * MOB-Q-2: every Qaza-affecting status change, on today and on a past day, with
 * the *other* day's Fajr already Missed + in debt — the state that made a past
 * edit read today's in-memory "missed" as its previous status.
 */

type From =
  | "no log"
  | "pending"
  | "completed"
  | "late"
  | "missed, not added"
  | "missed + added"
  | "qaza + added";
type To =
  | "completed"
  | "late"
  | "pending"
  | "missed, not added"
  | "missed + added"
  | "qaza + added";

const STATUS: Record<Exclude<From, "no log">, { status: PrayerStatus; addToQaza?: boolean }> = {
  pending: { status: "pending" },
  completed: { status: "completed" },
  late: { status: "delayed" },
  "missed, not added": { status: "missed", addToQaza: false },
  "missed + added": { status: "missed", addToQaza: true },
  "qaza + added": { status: "qaza", addToQaza: true },
};

const FROMS = Object.keys({ "no log": 0, ...STATUS }) as From[];
const TOS = Object.keys(STATUS) as To[];

const isDebt = (state: From | To) => state.startsWith("missed") || state.startsWith("qaza");
const isAdded = (state: From | To) => state.endsWith("+ added");

/** The counter change a `from → to` edit must make on the edited day. */
function expectedDelta(from: From, to: To): number {
  if (isDebt(to) && !isDebt(from)) return isAdded(to) ? 1 : 0;
  if (!isDebt(to) && isDebt(from)) return isAdded(from) ? -1 : 0;
  return 0;
}

const state = () => trackerStore.getState();
const remaining = async () => (await QazaRepository.getCounter("fajr")).remaining;

async function setStatus(date: string, target: Exclude<From, "no log">) {
  const { status, addToQaza } = STATUS[target];
  await state().setPrayerStatusOnDate(date, "fajr", status, { addToQaza });
}

beforeEach(resetTrackerStore);

const CASES = (["today", "past day"] as const).flatMap((day) =>
  FROMS.flatMap((from) => TOS.filter((to) => to !== from).map((to) => [day, from, to] as const)),
);

describe("Qaza debt across status changes (MOB-Q-2)", () => {
  it.each(CASES)("%s: %s → %s keeps the counter consistent", async (day, from, to) => {
    const today = getLocalDateString();
    const past = addDays(today, -3);
    const [edited, other] = day === "today" ? [today, past] : [past, today];

    // The other day's Fajr is Missed + in debt (today's in-memory status, for a past edit).
    await setStatus(other, "missed + added");
    expect(await remaining()).toBe(1);

    if (from !== "no log") await setStatus(edited, from);
    const before = await remaining();
    expect(before).toBe(1 + (isAdded(from) ? 1 : 0));

    await setStatus(edited, to);
    expect(await remaining()).toBe(before + expectedDelta(from, to));

    // Settling the edited day returns exactly the other day's debt — nothing
    // was skipped on the way in, nothing over-removed on the way out.
    await setStatus(edited, "completed");
    expect(await remaining()).toBe(1);
    expect(await PrayerRepository.getLog("fajr", other)).toMatchObject({
      status: "missed",
      qazaDebtAdded: true,
    });
  });

  it("today Missed + added, then an empty past day Missed + added, counts both (+2)", async () => {
    const today = getLocalDateString();
    await state().setPrayerStatus("fajr", "missed", { addToQaza: true });
    await state().setPrayerStatusOnDate(addDays(today, -3), "fajr", "missed", { addToQaza: true });

    expect(await remaining()).toBe(2);
    expect(state().qazaCounters.find((c) => c.prayerId === "fajr")?.remaining).toBe(2);
  });

  it.each([true, false])(
    "excusing and un-excusing a past day leaves its debt alone (added: %s)",
    async (addToQaza) => {
      const past = addDays(getLocalDateString(), -2);
      await state().setPrayerStatusOnDate(past, "fajr", "missed", { addToQaza });
      const before = await remaining();

      await state().setDayExcusedOnDate(past, "sick");
      await state().setDayExcusedOnDate(past, null);
      expect(await remaining()).toBe(before);

      // Completing it afterwards unwinds only what was added.
      await state().setPrayerStatusOnDate(past, "fajr", "completed");
      expect(await remaining()).toBe(0);
    },
  );

  it("a log created by a note (pending) on a past day doesn't count as prior debt", async () => {
    const past = addDays(getLocalDateString(), -1);
    await state().setPrayerStatus("fajr", "missed", { addToQaza: true });
    await state().setPrayerNotesOnDate(past, "fajr", "slept through");

    await state().setPrayerStatusOnDate(past, "fajr", "missed", { addToQaza: true });
    expect(await remaining()).toBe(2);
    await state().setPrayerStatusOnDate(past, "fajr", "completed");
    expect(await remaining()).toBe(1);
  });
});
