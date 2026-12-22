import {
  ADMIN_BROADCAST_INTERNAL_SCREENS,
  ADMIN_BROADCAST_LEGACY_INTERNAL_SCREENS,
} from "@munib-tracker/shared/admin-broadcasts";
import { describe, expect, it } from "vitest";
import {
  INTERNAL_SCREEN_LABELS,
  internalScreenNote,
  internalScreenOptionLabel,
  NEW_APP_SCREEN_NOTE,
} from "./internalScreens";

describe("internal screen labels", () => {
  it("names every allowlisted screen", () => {
    expect(Object.keys(INTERNAL_SCREEN_LABELS).sort()).toEqual(
      [...ADMIN_BROADCAST_INTERNAL_SCREENS].sort(),
    );
  });

  it("marks only screens older builds won't open", () => {
    expect(internalScreenOptionLabel("/quran")).toBe("Qur'an (/quran)");
    expect(internalScreenOptionLabel("/masjids")).toBe(
      "Masjid finder (/masjids) — new app versions",
    );
    for (const screen of ADMIN_BROADCAST_LEGACY_INTERNAL_SCREENS) {
      expect(internalScreenNote(screen)).toBeNull();
    }
    expect(internalScreenNote("/circles")).toBe(NEW_APP_SCREEN_NOTE);
    expect(internalScreenNote(null)).toBeNull();
  });
});
