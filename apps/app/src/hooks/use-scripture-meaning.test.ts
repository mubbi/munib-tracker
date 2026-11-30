import { act, renderHook } from "@testing-library/react-native";

import { useScriptureMeaning } from "@/hooks/use-scripture-meaning";
import i18n from "@/i18n";
import { getBundledEdition } from "@/lib/quran";
import { deferred } from "@/test-support/async";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

const mockFetchRemoteEditionSurah = jest.fn();
jest.mock("@/api/quran-remote", () => ({
  fetchRemoteEditionSurah: (editionId: string, surah: number) =>
    mockFetchRemoteEditionSurah(editionId, surah),
}));

const ENGLISH = "Zakat is only for the poor and the needy…";

async function setUiLanguage(lang: string) {
  await act(async () => {
    await i18n.changeLanguage(lang);
  });
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(async () => {
  await setUiLanguage("en");
  await resetPreferences();
  mockFetchRemoteEditionSurah.mockReset();
});

describe("useScriptureMeaning", () => {
  it("renders an empty English meaning when no excerpt is given", async () => {
    const { result } = await renderHook(() => useScriptureMeaning(null));
    expect(result.current).toEqual({ text: "", englishFallback: false });
  });

  it("reads a bundled edition (Urdu) without a remote fetch", async () => {
    await setPreferences({ locale: "ur", translationLocale: "ur" });
    await setUiLanguage("ur");
    const expected = getBundledEdition("ur-jalandhry", 9)["60"]?.trim();
    expect(expected).toBeTruthy();

    const { result } = await renderHook(() =>
      useScriptureMeaning(ENGLISH, { surah: 9, ayahFrom: 60 }),
    );
    await flush();
    expect(result.current).toEqual({ text: expected, englishFallback: false });
    expect(mockFetchRemoteEditionSurah).not.toHaveBeenCalled();
  });

  it("ignores a remote load that lands after unmount, but caches it for the next mount", async () => {
    const load = deferred<Record<string, string>>();
    mockFetchRemoteEditionSurah.mockReturnValue(load.promise);
    await setPreferences({ locale: "fr", translationLocale: "fr" });
    await setUiLanguage("fr");

    const ref = { surah: 2, ayahFrom: 255 };
    const first = await renderHook(() => useScriptureMeaning(ENGLISH, ref));
    expect(first.result.current).toEqual({ text: ENGLISH, englishFallback: true });
    await first.unmount();

    load.resolve({ "255": "Allah ! Point de divinité à part Lui" });
    await flush();

    const second = await renderHook(() => useScriptureMeaning(ENGLISH, ref));
    expect(second.result.current).toEqual({
      text: "Allah ! Point de divinité à part Lui",
      englishFallback: false,
    });
    expect(mockFetchRemoteEditionSurah).toHaveBeenCalledTimes(1);
  });
});

describe("useScriptureMeaning offline", () => {
  it("keeps the labelled English when the remote edition fails to load", async () => {
    mockFetchRemoteEditionSurah.mockRejectedValue(new Error("offline"));
    await setPreferences({ locale: "id", translationLocale: "id" });
    await setUiLanguage("id");
    const { result } = await renderHook(() =>
      useScriptureMeaning(ENGLISH, { surah: 4, ayahFrom: 1 }),
    );
    await flush();
    expect(mockFetchRemoteEditionSurah).toHaveBeenCalledWith(expect.any(String), 4);
    expect(result.current).toEqual({ text: ENGLISH, englishFallback: true });
  });
});
