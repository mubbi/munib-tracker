import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import type { MuhasabahItem } from "@munib-tracker/shared/types";

import { type VaultDoc, vault } from "@/lib/vault";
import { makeMuhasabahEntry } from "@/test-support/fixtures/self-review";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

import { DEFAULT_MUHASABAH_CONFIG } from "./model";
import { muhasabahReminderOptions } from "./reminder-options";

const UPDATED = "2026-11-20T21:00:00.000Z";

function doc(): VaultDoc<MuhasabahItem> {
  return {
    v: 1,
    items: {
      config: {
        ...DEFAULT_MUHASABAH_CONFIG,
        prefs: { ...DEFAULT_MUHASABAH_CONFIG.prefs, time: "21:45" },
        id: "config",
        updatedAt: UPDATED,
      },
      "entry:2026-11-19": {
        ...makeMuhasabahEntry("2026-11-19"),
        id: "entry:2026-11-19",
        updatedAt: UPDATED,
      },
      "entry:2026-11-18": {
        ...makeMuhasabahEntry("2026-11-18"),
        id: "entry:2026-11-18",
        updatedAt: UPDATED,
        deletedAt: UPDATED,
      },
    },
  } as VaultDoc<MuhasabahItem>;
}

async function enableMuhasabahReminder(): Promise<void> {
  await setPreferences({
    notificationPrefs: { ...DEFAULT_USER_PREFERENCES.notificationPrefs, muhasabah: true },
  });
}

afterEach(async () => {
  jest.restoreAllMocks();
  await resetPreferences();
});

describe("muhasabahReminderOptions", () => {
  it("is undefined while the reminder is off, without opening the vault", async () => {
    const read = jest.spyOn(vault, "read");
    await expect(muhasabahReminderOptions()).resolves.toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("returns the chosen time and the live reviewed dates", async () => {
    await enableMuhasabahReminder();
    jest.spyOn(vault, "read").mockResolvedValueOnce(doc() as never);
    await expect(muhasabahReminderOptions()).resolves.toEqual({
      time: "21:45",
      reviewedDates: ["2026-11-19"],
    });
  });

  it("falls back to bedtime when the vault is locked", async () => {
    await enableMuhasabahReminder();
    jest.spyOn(vault, "read").mockRejectedValueOnce(new Error("locked"));
    await expect(muhasabahReminderOptions()).resolves.toEqual({
      time: "bedtime",
      reviewedDates: [],
    });
  });
});
