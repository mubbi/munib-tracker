import { requestReminderReschedule } from "@/lib/notifications/reschedule";
import { quranCompanionPrefsStore } from "@/stores/quran-companion-prefs-store";
import { tajweedCoachingStore } from "@/stores/tajweed-coaching-store";

import { rebuildCoachingPlan, recordCoachingDrill, recordCoachingListen } from "./actions";
import { refreshCoachingPlan } from "./refresh";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);
jest.mock("./refresh", () => ({ refreshCoachingPlan: jest.fn() }));

const mockReschedule = requestReminderReschedule as jest.Mock;
const mockRefresh = refreshCoachingPlan as jest.Mock;

function setReminder(prefs: { revisionReminder?: boolean; tajweedInRevisionReminder?: boolean }) {
  quranCompanionPrefsStore.setState({
    prefs: { ...quranCompanionPrefsStore.getState().prefs, ...prefs },
  });
}

let recordDrill: jest.SpyInstance;
let recordListen: jest.SpyInstance;

beforeEach(() => {
  mockReschedule.mockClear();
  mockRefresh.mockReset();
  recordDrill = jest
    .spyOn(tajweedCoachingStore.getState(), "recordDrill")
    .mockResolvedValue(undefined);
  recordListen = jest
    .spyOn(tajweedCoachingStore.getState(), "recordListen")
    .mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("tajweed coaching actions", () => {
  it("records a drill and reschedules while the revision reminder shows tajweed", async () => {
    setReminder({ revisionReminder: true, tajweedInRevisionReminder: undefined });
    await recordCoachingDrill("ghunnah" as never, "good" as never);
    expect(recordDrill).toHaveBeenCalledWith("ghunnah", "good");
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });

  it("records a listen without rescheduling when the reminder is off", async () => {
    setReminder({ revisionReminder: false, tajweedInRevisionReminder: true });
    await recordCoachingListen("madd" as never);
    expect(recordListen).toHaveBeenCalledWith("madd");
    expect(mockReschedule).not.toHaveBeenCalled();
  });

  it("does not reschedule when the tajweed line is turned off", async () => {
    setReminder({ revisionReminder: true, tajweedInRevisionReminder: false });
    await recordCoachingListen("madd" as never);
    expect(mockReschedule).not.toHaveBeenCalled();
  });

  it("rebuilds the plan in the given language and returns the outcome", async () => {
    setReminder({ revisionReminder: true, tajweedInRevisionReminder: true });
    mockRefresh.mockResolvedValue({ outcome: "ok", plan: null });
    await expect(rebuildCoachingPlan("ur")).resolves.toBe("ok");
    expect(mockRefresh).toHaveBeenCalledWith({ language: "ur" });
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });
});
