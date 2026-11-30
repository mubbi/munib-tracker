import { setPlatform } from "@/test-support/platform";

import { shareNotesText } from "./export";

jest.mock("@/lib/quran", () => ({ getSurahAyahs: () => [] }));

/**
 * Regression: on web with no Web Share and no clipboard API (an insecure http
 * context, or no navigator), `await nav?.clipboard?.writeText(text)` resolved
 * to undefined without throwing, so the export reported "copied" and the UI
 * said "Notes copied to the clipboard" although nothing was copied.
 */
describe("shareNotesText on web without a clipboard API", () => {
  const nav = globalThis.navigator as unknown as Record<string, unknown>;
  let restorePlatform: () => void = () => {};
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
    setNav("share", undefined);
  });

  afterEach(() => {
    restorePlatform();
    for (const key of ["share", "clipboard"] as const) {
      const descriptor = saved[key];
      if (descriptor) Object.defineProperty(nav, key, descriptor);
      else delete nav[key];
    }
  });

  it("reports failed when navigator.clipboard is missing", async () => {
    setNav("clipboard", undefined);
    await expect(shareNotesText("text", "Title")).resolves.toBe("failed");
  });

  it("reports failed when the clipboard has no writeText", async () => {
    setNav("clipboard", {});
    await expect(shareNotesText("text", "Title")).resolves.toBe("failed");
  });

  it("reports failed when Web Share is cancelled and there is no clipboard", async () => {
    setNav(
      "share",
      jest.fn(() => Promise.reject(new Error("AbortError"))),
    );
    setNav("clipboard", undefined);
    await expect(shareNotesText("text", "Title")).resolves.toBe("failed");
  });

  it("still reports copied when the clipboard write succeeds", async () => {
    const writeText = jest.fn(async () => {});
    setNav("clipboard", { writeText });
    await expect(shareNotesText("text", "Title")).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledWith("text");
  });
});
