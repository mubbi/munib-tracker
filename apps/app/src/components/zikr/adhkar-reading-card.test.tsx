import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import { useQuranAyahCardsRanges } from "@/hooks/use-quran-ayah-range";
import type { QuranAyahCardsPayload } from "@/lib/quran-ayah-range";

import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { AdhkarReadingCard } from "./adhkar-reading-card";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/hooks/use-quran-ayah-range", () => ({
  useQuranAyahCardsRanges: jest.fn(() => ({ data: undefined })),
}));

const rangesMock = jest.mocked(useQuranAyahCardsRanges);

const BAQARAH_END: QuranAyahCardsPayload = {
  surah: 2,
  surahName: "Al-Baqarah",
  nameArabic: "ٱلْبَقَرَة",
  nameEnglish: "The Cow",
  revelationPlace: "madinah",
  ayahCount: 286,
  ayahs: [
    { ayah: 285, arabic: "ءَامَنَ ٱلرَّسُولُ", transliteration: "", translation: "", sajda: false },
    { ayah: 286, arabic: "لَا يُكَلِّفُ ٱللَّهُ", transliteration: "", translation: "", sajda: false },
  ],
};

const ITEM = buildZikrItem({
  title: "Basmala",
  arabic: "بِسْمِ اللَّهِ",
  transliteration: "  Bismillah  ",
  translation: "In the name of Allah",
  reference: "Musnad Ahmad 1",
});

type Props = Parameters<typeof AdhkarReadingCard>[0];

function renderCard(overrides: Partial<Props> = {}) {
  return renderWithTheme(
    <AdhkarReadingCard
      item={ITEM}
      position={2}
      total={5}
      target={3}
      done={false}
      optional={false}
      {...overrides}
    />,
  );
}

afterEach(resetPreferences);

describe("AdhkarReadingCard", () => {
  it("bands the Arabic while the zikr's recitation plays", async () => {
    await renderCard();
    expect(screen.queryByTestId("adhkar-arabic-reciting")).toBeNull();
    await renderCard({ reciting: true });
    expect(screen.getByTestId("adhkar-arabic-reciting")).toHaveTextContent("بِسْمِ اللَّهِ");
  });

  it("shows the position, repeat count, Arabic, transliteration, meaning and reference", async () => {
    await renderCard();
    expect(screen.getByText("2 of 5")).toBeTruthy();
    expect(screen.getByText("×3")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Basmala" })).toBeTruthy();
    expect(screen.getByText("بِسْمِ اللَّهِ")).toBeTruthy();
    expect(screen.getByText("Bismillah", { exact: true })).toBeTruthy();
    expect(screen.getByText("In the name of Allah")).toBeTruthy();
    expect(screen.getByText("Reference: Musnad Ahmad 1")).toBeTruthy();
    expect(screen.queryByText("Recited")).toBeNull();
    expect(screen.queryByText("Optional")).toBeNull();
  });

  it("says Once for a single recitation and marks a recited, optional zikr", async () => {
    await renderCard({ target: 1, done: true, optional: true });
    expect(screen.getByText("Once")).toBeTruthy();
    expect(screen.getByText("Recited")).toBeTruthy();
    expect(screen.getByText("Optional")).toBeTruthy();
    expect(
      screen.getByText(
        "Optional — only weak narrations support this Zikr, so it isn't required to complete the set.",
      ),
    ).toBeTruthy();
  });

  it("renders header actions and a footer when given", async () => {
    await renderCard({ actions: <Text>Fav</Text>, footer: <Text>Footer</Text> });
    expect(screen.getByText("Fav")).toBeTruthy();
    expect(screen.getByText("Footer")).toBeTruthy();
  });

  it("enlarges the Arabic when emphasised", async () => {
    const view = await renderCard();
    const base = flattenStyle(screen.getByText("بِسْمِ اللَّهِ").props.style).fontSize as number;
    await view.rerender(
      <AdhkarReadingCard
        item={ITEM}
        position={2}
        total={5}
        target={3}
        done={false}
        optional={false}
        emphasis
      />,
    );
    const big = flattenStyle(screen.getByText("بِسْمِ اللَّهِ").props.style).fontSize as number;
    expect(big).toBe(Math.round(base * 1.18));
  });

  it("skips empty transliteration, translation and reference", async () => {
    await renderCard({
      item: buildZikrItem({
        arabic: "سُبْحَانَ اللَّهِ",
        transliteration: undefined,
        translation: "",
        reference: undefined,
      }),
    });
    expect(screen.getByText("سُبْحَانَ اللَّهِ")).toBeTruthy();
    expect(screen.queryByText(/Reference:/)).toBeNull();
    expect(screen.queryByText("In the name of Allah")).toBeNull();
  });

  it("hides transliteration and translation when the reader turned them off", async () => {
    await renderCard();
    expect(screen.getByText("Bismillah", { exact: true })).toBeTruthy();
    await setPreferences({
      readingDisplay: { showTransliteration: false, showTranslation: false },
    });
    expect(screen.queryByText("Bismillah", { exact: true })).toBeNull();
    expect(screen.queryByText("In the name of Allah")).toBeNull();
  });

  describe("Qur'anic adhkar", () => {
    const quranItem = buildZikrItem({
      id: "before_sleep-baqarah-end",
      title: "Last two ayahs of Al-Baqarah",
      arabic: "ءَامَنَ ٱلرَّسُولُ … لَا يُكَلِّفُ ٱللَّهُ",
    });

    afterEach(() => rangesMock.mockReturnValue({ data: undefined } as never));

    it("reads the span as a mushaf passage, verse by verse, and plays from a tapped ayah", async () => {
      rangesMock.mockReturnValue({ data: [BAQARAH_END] } as never);
      const playAyah = jest.fn();
      await renderCard({ item: quranItem, quranAudio: { activeAyahId: null, playAyah } });
      const ayah = await screen.findByLabelText(/^2:286, /);
      expect(screen.getByLabelText(/^2:285, /)).toBeTruthy();
      // The zikr's joined paragraph gives way to the per-ayah passage.
      expect(screen.queryByText("ءَامَنَ ٱلرَّسُولُ … لَا يُكَلِّفُ ٱللَّهُ")).toBeNull();
      await fireEvent.press(ayah);
      expect(playAyah).toHaveBeenCalledWith(2, 286);
    });

    it("reads the zikr's own text until the ayahs load", async () => {
      await renderCard({ item: quranItem });
      expect(await screen.findByText("ءَامَنَ ٱلرَّسُولُ … لَا يُكَلِّفُ ٱللَّهُ")).toBeTruthy();
    });
  });
});
