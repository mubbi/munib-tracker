import type { AyahNote } from "@munib-tracker/shared/types";
import { Share } from "react-native";

import { setPlatform } from "@/test-support/platform";

import { BUNDLED_ARABIC_SOURCE, buildQuranNotesExport, shareNotesText } from "./export";

jest.mock("@/lib/quran", () => ({
  getSurahAyahs: (surah: number) =>
    surah === 2 ? [{ arabic: "AYAH-ONE" }, { arabic: "AYAH-TWO" }] : [],
}));

const at = "2026-11-01T00:00:00.000Z";

function note(id: string, overrides: Partial<AyahNote> = {}): AyahNote {
  return {
    id,
    surah: 2,
    ayah: 1,
    body: `body ${id}`,
    tags: [],
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

const NOTES: AyahNote[] = [
  note("a", { surah: 2, ayah: 1 }),
  note("b", { surah: 2, ayah: 3 }),
  note("c", { surah: 999, ayah: 1 }),
  note("gone", { surah: 2, ayah: 2, deletedAt: at }),
];

describe("buildQuranNotesExport", () => {
  it("exports every live note under the all-notes title, without ayah text", async () => {
    const text = await buildQuranNotesExport(NOTES, { format: "markdown", includeAyahText: false });
    expect(text.startsWith("# My Qur'an notes\n")).toBe(true);
    expect(text).toContain("## 2. Al-Baqarah");
    // Unknown surah numbers fall back to the number itself.
    expect(text).toContain("## 999. 999");
    expect(text).toContain("body a");
    expect(text).toContain("body c");
    expect(text).not.toContain("body gone");
    expect(text).not.toContain("AYAH-ONE");
    expect(text).not.toContain(BUNDLED_ARABIC_SOURCE);
  });

  it("limits the export to one surah and titles it by name", async () => {
    const text = await buildQuranNotesExport(NOTES, {
      format: "plain",
      surah: 2,
      includeAyahText: false,
    });
    expect(text.startsWith("My notes on Al-Baqarah\n")).toBe(true);
    expect(text).toContain("body a");
    expect(text).not.toContain("body c");
  });

  it("titles an unknown surah by its number", async () => {
    const text = await buildQuranNotesExport(NOTES, {
      format: "plain",
      surah: 999,
      includeAyahText: false,
    });
    expect(text.startsWith("My notes on 999\n")).toBe(true);
    expect(text).toContain("body c");
    expect(text).not.toContain("body a");
  });

  it("adds bundled ayah text with the source credit, skipping ayahs it doesn't have", async () => {
    const text = await buildQuranNotesExport(NOTES, {
      format: "markdown",
      surah: 2,
      includeAyahText: true,
    });
    expect(text).toContain("AYAH-ONE");
    // 2:3 is beyond the mocked corpus: its note is still exported, just without ayah text.
    expect(text).toContain("body b");
    expect(text).not.toContain("AYAH-TWO");
    expect(text).toContain(`_Arabic text: ${BUNDLED_ARABIC_SOURCE}_`);
  });
});

describe("shareNotesText", () => {
  let restorePlatform: () => void = () => {};
  afterEach(() => {
    restorePlatform();
    restorePlatform = () => {};
    jest.restoreAllMocks();
  });

  describe("native", () => {
    beforeEach(() => {
      restorePlatform = setPlatform({ OS: "ios" });
    });

    it("opens the share sheet", async () => {
      const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
      await expect(shareNotesText("text", "Title")).resolves.toBe("shared");
      expect(share).toHaveBeenCalledWith({ message: "text", title: "Title" });
    });

    it("reports failure when the share sheet throws", async () => {
      jest.spyOn(Share, "share").mockRejectedValue(new Error("nope"));
      await expect(shareNotesText("text", "Title")).resolves.toBe("failed");
    });
  });

  describe("web", () => {
    const nav = globalThis.navigator as unknown as Record<string, unknown>;
    let saved: { share?: PropertyDescriptor; clipboard?: PropertyDescriptor };

    function setNav(key: "share" | "clipboard", value: unknown): void {
      Object.defineProperty(nav, key, { configurable: true, writable: true, value });
    }

    beforeEach(() => {
      restorePlatform = setPlatform({ OS: "web" });
      saved = {
        share: Object.getOwnPropertyDescriptor(nav, "share"),
        clipboard: Object.getOwnPropertyDescriptor(nav, "clipboard"),
      };
    });

    afterEach(() => {
      for (const key of ["share", "clipboard"] as const) {
        const descriptor = saved[key];
        if (descriptor) Object.defineProperty(nav, key, descriptor);
        else delete nav[key];
      }
    });

    it("uses Web Share when available", async () => {
      const share = jest.fn(async () => {});
      const writeText = jest.fn(async () => {});
      setNav("share", share);
      setNav("clipboard", { writeText });
      await expect(shareNotesText("text", "Title")).resolves.toBe("shared");
      expect(share).toHaveBeenCalledWith({ title: "Title", text: "text" });
      expect(writeText).not.toHaveBeenCalled();
    });

    it("falls back to the clipboard when Web Share is cancelled", async () => {
      const writeText = jest.fn(async () => {});
      setNav(
        "share",
        jest.fn(() => Promise.reject(new Error("AbortError"))),
      );
      setNav("clipboard", { writeText });
      await expect(shareNotesText("text", "Title")).resolves.toBe("copied");
      expect(writeText).toHaveBeenCalledWith("text");
    });

    it("copies to the clipboard without Web Share", async () => {
      const writeText = jest.fn(async () => {});
      setNav("share", undefined);
      setNav("clipboard", { writeText });
      await expect(shareNotesText("text", "Title")).resolves.toBe("copied");
      expect(writeText).toHaveBeenCalledWith("text");
    });

    it("reports failure when the clipboard write is refused", async () => {
      setNav("share", undefined);
      setNav("clipboard", { writeText: jest.fn(() => Promise.reject(new Error("denied"))) });
      await expect(shareNotesText("text", "Title")).resolves.toBe("failed");
    });
  });
});
