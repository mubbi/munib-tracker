import type { DurudItem, ZikrHadithContext } from "@munib-tracker/shared/types";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { loadDuroodHadith } from "@/lib/content-loaders";
import { deferred } from "@/test-support/async";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { DuroodSourceCard } from "./durood-source-card";

jest.mock("@/lib/content-loaders", () => ({ loadDuroodHadith: jest.fn() }));

const load = loadDuroodHadith as jest.Mock;

const ITEM: DurudItem = {
  id: "d1",
  title: "Durood Ibrahimi",
  arabic: "اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ",
  translation: "O Allah, send prayers upon Muhammad",
  reference: "Sahih al-Bukhari 3370",
};

const CONTEXT: ZikrHadithContext = {
  sources: [
    {
      collection: "bukhari",
      hadithNumber: 3370,
      reference: "Sahih al-Bukhari 3370",
      grade: "Sahih",
      arabic: "حَدَّثَنَا قَيْسُ بْنُ حَفْصٍ",
      english: "Narrated Ka'b bin Ujra: …",
      translations: { ur: "کعب بن عجرہ نے بیان کیا" },
    },
    {
      collection: "abudawud",
      hadithNumber: 976,
      reference: "Sunan Abi Dawud 976",
      arabic: "حَدَّثَنَا حَفْصُ بْنُ عُمَرَ",
      english: "Ka'b ibn Ujrah said: …",
    },
    {
      collection: "tirmidhi",
      hadithNumber: 483,
      reference: "Jami' at-Tirmidhi 483",
      grade: "Da'if",
      arabic: "حَدَّثَنَا مَحْمُودُ",
      english: "Narrated Abu Humaid: …",
    },
  ],
};

const READ = "Read the full hadith";
const HIDE = "Hide hadith";

beforeEach(() => {
  load.mockReset();
  load.mockResolvedValue({ d1: CONTEXT });
});
afterEach(resetPreferences);

describe("DuroodSourceCard", () => {
  it("lists each citation with its grade badge (unknown grades get none)", async () => {
    await renderWithTheme(<DuroodSourceCard item={ITEM} />);
    await waitFor(() => expect(screen.getByText("Sunan Abi Dawud 976")).toBeTruthy());
    expect(screen.getByText("Source hadith")).toBeTruthy();
    expect(screen.getByLabelText("Sahih — Sahih")).toBeTruthy();
    expect(screen.queryByLabelText(/Da'if/)).toBeNull();
    expect(screen.queryByText("Narrated Ka'b bin Ujra: …")).toBeNull();
  });

  it("expands to the full narrations and collapses again", async () => {
    await renderWithTheme(<DuroodSourceCard item={ITEM} />);
    await fireEvent.press(await screen.findByText(READ));
    expect(screen.getByText("Narrated Ka'b bin Ujra: …")).toBeTruthy();
    expect(screen.getByText("حَدَّثَنَا قَيْسُ بْنُ حَفْصٍ")).toBeTruthy();
    expect(screen.getByText("Sahih al-Bukhari 3370 · Sahih")).toBeTruthy();
    expect(screen.getByRole("button", { name: HIDE }).props.accessibilityState).toMatchObject({
      expanded: true,
    });
    await fireEvent.press(screen.getByText(HIDE));
    expect(screen.queryByText("Narrated Ka'b bin Ujra: …")).toBeNull();
  });

  it("opens expanded from the list's info button and collapses when paging to another durood", async () => {
    load.mockResolvedValue({ d1: CONTEXT, d2: CONTEXT });
    const view = await renderWithTheme(<DuroodSourceCard item={ITEM} defaultExpanded />);
    expect(await screen.findByText(HIDE)).toBeTruthy();
    await fireEvent.press(screen.getByText(HIDE));
    await view.rerender(<DuroodSourceCard item={{ ...ITEM, id: "d2" }} defaultExpanded />);
    expect(await screen.findByText(HIDE)).toBeTruthy();
  });

  it("shows the dataset translation and, for an Arabic reader, no duplicate Arabic", async () => {
    await renderWithTheme(<DuroodSourceCard item={ITEM} defaultExpanded />);
    await setPreferences({ translationLocale: "ur" });
    expect(await screen.findByText("کعب بن عجرہ نے بیان کیا")).toBeTruthy();

    await setPreferences({ translationLocale: "ar" });
    // The narration's Arabic is the "translation" line; it is not repeated above it.
    expect(screen.getAllByText("حَدَّثَنَا قَيْسُ بْنُ حَفْصٍ")).toHaveLength(1);
  });

  it("falls back to the item's own citation when it has no dataset narration", async () => {
    load.mockResolvedValue({});
    await renderWithTheme(<DuroodSourceCard item={{ ...ITEM, reference: " Musnad Ahmad 1 " }} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.getByText("Musnad Ahmad 1")).toBeTruthy();
    expect(screen.queryByText(READ)).toBeNull();
  });

  it("keeps the citation when the narrations chunk fails to load", async () => {
    load.mockRejectedValue(new Error("offline"));
    await renderWithTheme(<DuroodSourceCard item={ITEM} />);
    await waitFor(() => expect(screen.getByText("Sahih al-Bukhari 3370")).toBeTruthy());
    expect(screen.queryByText(READ)).toBeNull();
  });

  it("renders nothing without narrations or a citation", async () => {
    load.mockResolvedValue({});
    await renderWithTheme(<DuroodSourceCard item={{ ...ITEM, reference: undefined }} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.queryByText("Source hadith")).toBeNull();
  });

  it("ignores loads that finish after the card is gone", async () => {
    const ok = deferred<Record<string, ZikrHadithContext>>();
    const failing = deferred<Record<string, ZikrHadithContext>>();
    load.mockReturnValueOnce(ok.promise).mockReturnValueOnce(failing.promise);
    const view = await renderWithTheme(<DuroodSourceCard item={ITEM} />);
    await view.rerender(<DuroodSourceCard item={{ ...ITEM, id: "d2" }} />);
    // Still loading: the item's own citation shows, no narrations yet.
    expect(screen.getByText("Sahih al-Bukhari 3370")).toBeTruthy();
    expect(screen.queryByText(READ)).toBeNull();
    await view.unmount();
    ok.resolve({ d1: CONTEXT });
    failing.reject(new Error("late"));
    await ok.promise;
    await failing.promise.catch(() => undefined);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
