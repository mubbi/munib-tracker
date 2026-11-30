import { quranCompanionPrefsStore } from "@/stores/quran-companion-prefs-store";

import { updateCompanionPrefs } from "./companion-shortcuts";
import { setSetting } from "./shortcuts";

jest.mock("./shortcuts", () => ({ setSetting: jest.fn(async () => {}) }));

const mockSetSetting = setSetting as jest.MockedFunction<typeof setSetting>;

describe("updateCompanionPrefs", () => {
  let update: jest.SpyInstance;

  beforeEach(() => {
    mockSetSetting.mockClear();
    update = jest.spyOn(quranCompanionPrefsStore.getState(), "update").mockResolvedValue(undefined);
  });

  afterEach(() => {
    update.mockRestore();
  });

  it("routes registered prefs through their settings and skips the store when nothing is internal", async () => {
    await updateCompanionPrefs({ practiceView: "mushaf", revisionReminder: true } as never);
    expect(mockSetSetting).toHaveBeenCalledWith("quran.practice.practiceView", "mushaf");
    expect(mockSetSetting).toHaveBeenCalledWith("notifications.quran.revisionReminder", true);
    expect(update).not.toHaveBeenCalled();
  });

  it("writes internal app-state fields straight to the store", async () => {
    await updateCompanionPrefs({ coachDismissed: true, pronunciationConsentAt: "2026-01-01" });
    expect(mockSetSetting).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      coachDismissed: true,
      pronunciationConsentAt: "2026-01-01",
    });
  });

  it("throws for a pref with no registered setting", async () => {
    await expect(updateCompanionPrefs({ notAPref: 1 } as never)).rejects.toThrow(
      'Practice pref "notAPref" has no registered setting',
    );
    expect(update).not.toHaveBeenCalled();
  });
});
