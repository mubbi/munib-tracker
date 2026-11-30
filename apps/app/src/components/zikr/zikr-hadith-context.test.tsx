import type { ZikrHadithContext as ContextData } from "@munib-tracker/shared/types";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { loadZikrHadith } from "@/lib/content-loaders";
import { deferred } from "@/test-support/async";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { hadithGradeClass, ZikrHadithContext } from "./zikr-hadith-context";

jest.mock("@/lib/content-loaders", () => ({ loadZikrHadith: jest.fn() }));

const load = loadZikrHadith as jest.Mock;

const CONTEXT: ContextData = {
  sources: [
    {
      collection: "muslim",
      hadithNumber: 2723,
      reference: "Sahih Muslim 2723",
      grade: "Sahih",
      arabic: "عَنْ عَبْدِ اللَّهِ",
      english: "Abdullah reported: …",
    },
    {
      collection: "tirmidhi",
      hadithNumber: 3575,
      reference: "Jami' at-Tirmidhi 3575",
      grade: "Hasan Sahih",
      prayers: ["fajr", "maghrib"],
      arabic: "عَنْ مُعَاذِ",
      english: "Mu'adh narrated: …",
    },
    {
      collection: "abudawud",
      hadithNumber: 5090,
      reference: "Sunan Abi Dawud 5090",
      prayers: ["isha"],
      arabic: "حَدَّثَنَا عَبَّاسُ",
      english: "Abu Bakrah said: …",
    },
  ],
};

const READ = "Read the full hadith";
const HIDE = "Hide hadith";
const WHY = "Why we recite this";

const ITEM = buildZikrItem({ id: "z1", virtues: "Protection until evening", reference: "Ahmad 1" });

beforeEach(() => {
  load.mockReset();
  load.mockResolvedValue({ z1: CONTEXT });
});
afterEach(resetPreferences);

describe("ZikrHadithContext", () => {
  it("shows the virtue line and expands the sourced narrations with grade badges", async () => {
    await renderWithTheme(<ZikrHadithContext item={ITEM} />);
    expect(screen.getByText("Protection until evening")).toBeTruthy();
    await fireEvent.press(await screen.findByText(READ));
    expect(screen.getByText("Sahih Muslim 2723")).toBeTruthy();
    expect(screen.getByText("Abdullah reported: …")).toBeTruthy();
    expect(screen.getByText("عَنْ عَبْدِ اللَّهِ")).toBeTruthy();
    expect(screen.getByLabelText("Sahih — Sahih")).toBeTruthy();
    expect(screen.getByLabelText("Hasan — Hasan Sahih")).toBeTruthy();
    // No published grade → no badge.
    expect(screen.getByText("Sunan Abi Dawud 5090")).toBeTruthy();
    expect(screen.getAllByLabelText(/ — /)).toHaveLength(2);
    expect(screen.getByRole("button", { name: HIDE }).props.accessibilityState).toMatchObject({
      expanded: true,
    });
    await fireEvent.press(screen.getByText(HIDE));
    expect(screen.queryByText("Abdullah reported: …")).toBeNull();
    expect(screen.getByText(READ)).toBeTruthy();
  });

  it("keeps only the narrations for the salah being read for", async () => {
    await renderWithTheme(<ZikrHadithContext item={ITEM} prayer="isha" />);
    await fireEvent.press(await screen.findByText(READ));
    expect(screen.getByText("Sahih Muslim 2723")).toBeTruthy();
    expect(screen.getByText("Sunan Abi Dawud 5090")).toBeTruthy();
    expect(screen.queryByText("Jami' at-Tirmidhi 3575")).toBeNull();
  });

  it("uses the salah-specific virtue when there is one", async () => {
    const item = { ...ITEM, prayerVirtues: { fajr: "Recite three times after Fajr" } };
    await renderWithTheme(<ZikrHadithContext item={item} prayer="fajr" />);
    expect(screen.getByText("Recite three times after Fajr")).toBeTruthy();
    expect(screen.queryByText("Protection until evening")).toBeNull();
  });

  it("does not repeat the Arabic narration for an Arabic reader", async () => {
    await renderWithTheme(<ZikrHadithContext item={ITEM} />);
    await fireEvent.press(await screen.findByText(READ));
    expect(screen.getAllByText("عَنْ عَبْدِ اللَّهِ")).toHaveLength(1);
    await setPreferences({ translationLocale: "ar" });
    // The Arabic is the "translation" line; it is not repeated above it.
    expect(screen.getAllByText("عَنْ عَبْدِ اللَّهِ")).toHaveLength(1);
  });

  it("badges a weak narration as weak", async () => {
    load.mockResolvedValue({
      z1: { sources: [{ ...CONTEXT.sources[0], grade: "Da'if (Al-Albani)" }] },
    });
    await renderWithTheme(<ZikrHadithContext item={ITEM} />);
    await fireEvent.press(await screen.findByText(READ));
    expect(screen.getByLabelText("Weak (da'if) — Da'if (Al-Albani)")).toBeTruthy();
  });

  it("hides the virtue where the card above already shows it", async () => {
    await renderWithTheme(<ZikrHadithContext item={ITEM} showVirtue={false} />);
    expect(await screen.findByText(READ)).toBeTruthy();
    expect(screen.queryByText("Protection until evening")).toBeNull();
  });

  it("cites the item's own reference when the narration is outside the six books", async () => {
    load.mockResolvedValue({ z1: { sources: [], outsideSixBooks: true } });
    await renderWithTheme(<ZikrHadithContext item={ITEM} showVirtue={false} />);
    expect(
      await screen.findByText(
        "This narration is recorded outside the six major hadith collections — see Ahmad 1.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(READ)).toBeNull();
  });

  it("cites an empty reference when an outside narration has none", async () => {
    load.mockResolvedValue({ z1: { sources: [], outsideSixBooks: true } });
    await renderWithTheme(
      <ZikrHadithContext item={{ ...ITEM, reference: undefined }} showVirtue={false} />,
    );
    expect(
      await screen.findByText(
        "This narration is recorded outside the six major hadith collections — see .",
      ),
    ).toBeTruthy();
  });

  it("shows only the virtue when the zikr has no sourced hadith", async () => {
    load.mockResolvedValue({});
    await renderWithTheme(<ZikrHadithContext item={ITEM} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.getByText(WHY)).toBeTruthy();
    expect(screen.getByText("Protection until evening")).toBeTruthy();
    expect(screen.queryByText(READ)).toBeNull();
  });

  it("renders nothing without a virtue, narrations or a citation", async () => {
    load.mockRejectedValue(new Error("offline"));
    await renderWithTheme(<ZikrHadithContext item={ITEM} showVirtue={false} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.queryByText(WHY)).toBeNull();
  });

  it("collapses again when the session moves on to another zikr", async () => {
    load.mockResolvedValue({ z1: CONTEXT, z2: CONTEXT });
    const view = await renderWithTheme(<ZikrHadithContext item={ITEM} />);
    await fireEvent.press(await screen.findByText(READ));
    expect(screen.getByText(HIDE)).toBeTruthy();
    await view.rerender(<ZikrHadithContext item={{ ...ITEM, id: "z2" }} />);
    expect(await screen.findByText(READ)).toBeTruthy();
    expect(screen.queryByText(HIDE)).toBeNull();
  });

  it("ignores loads that finish after the zikr changed or the card is gone", async () => {
    const ok = deferred<Record<string, ContextData>>();
    const failing = deferred<Record<string, ContextData>>();
    load.mockReturnValueOnce(ok.promise).mockReturnValueOnce(failing.promise);
    const view = await renderWithTheme(<ZikrHadithContext item={ITEM} />);
    await view.rerender(<ZikrHadithContext item={{ ...ITEM, id: "z2" }} />);
    expect(screen.queryByText(READ)).toBeNull();
    await view.unmount();
    ok.resolve({ z1: CONTEXT });
    failing.reject(new Error("late"));
    await ok.promise;
    await failing.promise.catch(() => undefined);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("treats a stale load for a previous zikr as still loading", async () => {
    const second = deferred<Record<string, ContextData>>();
    load.mockResolvedValueOnce({ z1: CONTEXT }).mockReturnValueOnce(second.promise);
    const view = await renderWithTheme(<ZikrHadithContext item={ITEM} />);
    expect(await screen.findByText(READ)).toBeTruthy();
    await view.rerender(<ZikrHadithContext item={{ ...ITEM, id: "z2" }} />);
    // z1's data is not shown for z2 while z2 loads.
    expect(screen.queryByText(READ)).toBeNull();
    expect(screen.getByText("Protection until evening")).toBeTruthy();
  });
});

describe("hadithGradeClass", () => {
  it.each([
    ["Daif (Al-Albani)", "daif"],
    ["Da'if", "daif"],
    ["  Weak chain", "daif"],
    ["Hasan Sahih", "hasan"],
    ["Sahih (Al-Albani)", "sahih"],
    ["Marfu", "sahih"],
  ])("buckets %s as %s", (grade, expected) => {
    expect(hadithGradeClass(grade)).toBe(expected);
  });
});
