import { act, renderHook, screen } from "@testing-library/react-native";

import { ReligiousTextStack } from "@/components/content/religious-text-stack";
import { ScriptureMeaning } from "@/components/content/scripture-meaning";
import { ThemedText } from "@/components/themed-text";
import { useScriptureMeaning } from "@/hooks/use-scripture-meaning";
import i18n from "@/i18n";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);

const mockFetchRemoteEditionSurah = jest.fn();
jest.mock("@/api/quran-remote", () => ({
  fetchRemoteEditionSurah: (editionId: string, surah: number) =>
    mockFetchRemoteEditionSurah(editionId, surah),
}));

const ENGLISH = "Zakat is only for the poor and the needy…";
const AYAH = { surah: 9, ayahFrom: 60 };
const labelText = () => i18n.t("scriptureMeaning.englishLabel");

async function setUiLanguage(lang: string) {
  await act(async () => {
    await i18n.changeLanguage(lang);
  });
}

/** Lets the (mocked) edition fetch resolve and the hook re-render. */
async function flushDatasetLoad() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("D45 scripture meaning", () => {
  afterEach(async () => {
    await setUiLanguage("en");
    await resetPreferences();
    mockFetchRemoteEditionSurah.mockReset();
  });

  it("shows the English meaning without a label in an English UI", async () => {
    await renderWithTheme(
      <ScriptureMeaning english={ENGLISH}>
        {(text) => <ThemedText>{text}</ThemedText>}
      </ScriptureMeaning>,
    );
    expect(screen.getByText(ENGLISH)).toBeTruthy();
    expect(screen.queryByText(labelText())).toBeNull();
  });

  it("labels a hadith meaning as English in a non-English UI", async () => {
    await setPreferences({ locale: "fr", translationLocale: "fr" });
    await renderWithTheme(
      <ScriptureMeaning english={ENGLISH}>
        {(text) => <ThemedText>{text}</ThemedText>}
      </ScriptureMeaning>,
    );
    await setUiLanguage("fr");
    expect(screen.getByText(ENGLISH)).toBeTruthy();
    expect(screen.getByText(labelText())).toBeTruthy();
    expect(mockFetchRemoteEditionSurah).not.toHaveBeenCalled();
  });

  it("keeps the labelled English in ReligiousTextStack when the dataset fetch fails (offline)", async () => {
    mockFetchRemoteEditionSurah.mockRejectedValue(new Error("offline"));
    await setPreferences({ locale: "kk", translationLocale: "kk" });
    await renderWithTheme(<ReligiousTextStack translation={ENGLISH} quranRef={AYAH} compact />);
    await setUiLanguage("kk");
    await flushDatasetLoad();
    expect(screen.getByText(ENGLISH)).toBeTruthy();
    expect(screen.getByText(labelText())).toBeTruthy();
  });

  it("resolves a Qur'an excerpt from the user's dataset translation edition", async () => {
    mockFetchRemoteEditionSurah.mockResolvedValue({ "60": "Sadakalar ancak fakirler…" });
    await setPreferences({ locale: "tr", translationLocale: "tr" });
    await setUiLanguage("tr");
    const { result } = await renderHook(() => useScriptureMeaning(ENGLISH, AYAH));
    await flushDatasetLoad();
    expect(mockFetchRemoteEditionSurah).toHaveBeenCalledWith("tr-diyanet", 9);
    expect(result.current).toEqual({ text: "Sadakalar ancak fakirler…", englishFallback: false });
  });

  it("drops the previous edition's text when the edition changes and the new load fails", async () => {
    mockFetchRemoteEditionSurah.mockImplementation(async (editionId: string) => {
      if (editionId === "tr-diyanet") return { "60": "Sadakalar ancak fakirler…" };
      throw new Error("offline");
    });
    await setPreferences({ locale: "tr", translationLocale: "tr" });
    await setUiLanguage("tr");
    const { result } = await renderHook(() => useScriptureMeaning(ENGLISH, AYAH));
    await flushDatasetLoad();
    expect(result.current.text).toBe("Sadakalar ancak fakirler…");

    await setPreferences({ locale: "tr", translationLocale: "kk" });
    await flushDatasetLoad();
    expect(result.current).toEqual({ text: ENGLISH, englishFallback: true });
  });

  it("never shows another surah's ayah under a new reference whose load fails", async () => {
    mockFetchRemoteEditionSurah.mockImplementation(async (_editionId: string, surah: number) => {
      if (surah === 9) return { "60": "kk 9:60", "5": "kk 9:5" };
      throw new Error("offline");
    });
    // An edition no earlier test cached, so surah 9 (with ayah 5) is loaded here.
    await setPreferences({ locale: "kk", translationLocale: "kk" });
    await setUiLanguage("kk");
    const { result, rerender } = await renderHook(
      ({ ref }: { ref: { surah: number; ayahFrom: number } }) => useScriptureMeaning(ENGLISH, ref),
      { initialProps: { ref: AYAH } },
    );
    await flushDatasetLoad();
    expect(result.current.englishFallback).toBe(false);

    // Same ayah number (5) exists in the cached surah 9 — it must not leak into 3:5.
    await rerender({ ref: { surah: 3, ayahFrom: 5 } });
    await flushDatasetLoad();
    expect(result.current).toEqual({ text: ENGLISH, englishFallback: true });
  });

  it("keeps long story spans on the labelled English (no dataset fetch)", async () => {
    await setPreferences({ locale: "tr", translationLocale: "tr" });
    await setUiLanguage("tr");
    const { result } = await renderHook(() =>
      useScriptureMeaning(ENGLISH, { surah: 2, ayahFrom: 30, ayahTo: 39 }),
    );
    expect(result.current).toEqual({ text: ENGLISH, englishFallback: true });
    expect(mockFetchRemoteEditionSurah).not.toHaveBeenCalled();
  });
});
