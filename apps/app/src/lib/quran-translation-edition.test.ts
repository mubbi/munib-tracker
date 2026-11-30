import { isRtlLocale } from "@munib-tracker/shared/i18n";
import type { AppLocale } from "@munib-tracker/shared/types";

import { isRemoteEdition } from "@/api/quran-remote";
import { RTL_LOCALES } from "@/lib/i18n/rtl-locale";
import {
  BUNDLED_TRANSLATION_FALLBACK_ID,
  resolveTranslationEdition,
  translationEditionDirection,
} from "@/lib/quran-translation-edition";
import { ALL_QURAN_TRANSLATIONS } from "@/lib/quran-translation-options";

describe("resolveTranslationEdition", () => {
  it("resolves a bundled edition to itself", () => {
    expect(isRemoteEdition("ur-jalandhry")).toBe(false);
    expect(resolveTranslationEdition("ur-jalandhry")).toMatchObject({
      id: "ur-jalandhry",
      name: "Jalandhry",
    });
  });

  it.each([["fa-makarem"], ["ps-khan"], ["ku-tanzil"]])(
    "resolves the remote RTL edition %s to itself, not the first bundled edition",
    (id) => {
      expect(isRemoteEdition(id)).toBe(true);
      expect(resolveTranslationEdition(id)?.id).toBe(id);
      expect(translationEditionDirection(id)).toBe("rtl");
    },
  );

  it("keeps a remote LTR edition left-to-right", () => {
    expect(resolveTranslationEdition("fr-hamidullah")?.id).toBe("fr-hamidullah");
    expect(translationEditionDirection("fr-hamidullah")).toBe("ltr");
  });

  it("falls back from an unknown id to the bundled English edition (documented fallback)", () => {
    expect(resolveTranslationEdition("xx-unknown")?.id).toBe(BUNDLED_TRANSLATION_FALLBACK_ID);
    expect(translationEditionDirection("xx-unknown")).toBe("ltr");
  });

  it("gives every translation the direction of its language (RTL_LOCALES)", () => {
    for (const edition of ALL_QURAN_TRANSLATIONS) {
      const language = edition.language as AppLocale;
      const expected = RTL_LOCALES.has(language) || isRtlLocale(language) ? "rtl" : "ltr";
      expect({ id: edition.id, dir: translationEditionDirection(edition.id) }).toEqual({
        id: edition.id,
        dir: expected,
      });
    }
  });
});
