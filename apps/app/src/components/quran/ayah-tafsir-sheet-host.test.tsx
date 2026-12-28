import { act } from "@testing-library/react-native";
import { AyahTafsirSheetHost } from "@/components/quran/ayah-tafsir-sheet-host";
import { TafsirAyahSheet } from "@/components/quran/tafsir-ayah-sheet";
import { TafsirPickerSheet } from "@/components/quran/tafsir-picker-sheet";
import { lastProps } from "@/test-support/mock-calls";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/quran/tafsir-ayah-sheet", () => ({ TafsirAyahSheet: jest.fn(() => null) }));
jest.mock("@/components/quran/tafsir-picker-sheet", () => ({
  TafsirPickerSheet: jest.fn(() => null),
}));

const mockQuranPrefs: { preferredTafsirId: string | undefined } = { preferredTafsirId: "" };
jest.mock("@/stores/quran-store", () => ({ useQuranPrefs: () => mockQuranPrefs }));

const mockUpdateQuranPrefs = jest.fn(async () => {});
jest.mock("@/lib/settings/quran-shortcuts", () => ({
  updateQuranPrefs: (patch: unknown) => mockUpdateQuranPrefs(patch),
}));

type Query = {
  data: { editionId: string; ayahs: Record<string, string> } | undefined;
  isPending: boolean;
  isError: boolean;
  refetch: jest.Mock;
};
let mockQuery: Query;
const mockUseTafsirSurah = jest.fn((_id: string | null, _surah: number) => mockQuery);
jest.mock("@/hooks/use-quran", () => ({
  useTafsirSurah: (id: string | null, surah: number) => mockUseTafsirSurah(id, surah),
}));

const IBN_KATHIR = "en-tafisr-ibn-kathir";

const picker = () => lastProps(jest.mocked(TafsirPickerSheet));
const sheet = () => lastProps(jest.mocked(TafsirAyahSheet));

async function setup(ayah: number | null, onClose = jest.fn()) {
  await renderWithTheme(<AyahTafsirSheetHost surah={2} ayah={ayah} onClose={onClose} />);
  return { onClose };
}

describe("AyahTafsirSheetHost", () => {
  beforeEach(async () => {
    await setPreferences({ translationLocale: "en", locale: "en" });
    mockQuranPrefs.preferredTafsirId = "";
    mockQuery = { data: undefined, isPending: false, isError: false, refetch: jest.fn() };
    mockUseTafsirSurah.mockClear();
    mockUpdateQuranPrefs.mockClear();
    jest.mocked(TafsirAyahSheet).mockClear();
    jest.mocked(TafsirPickerSheet).mockClear();
  });
  afterEach(resetPreferences);

  it("stays closed and fetches nothing without an ayah", async () => {
    mockQuranPrefs.preferredTafsirId = IBN_KATHIR;
    await setup(null);
    expect(mockUseTafsirSurah).toHaveBeenCalledWith(null, 2);
    expect(picker().visible).toBe(false);
    expect(sheet()).toEqual(
      expect.objectContaining({ visible: false, ayah: 1, text: undefined, loading: false }),
    );
  });

  describe("with no tafsir chosen", () => {
    it("offers the picker first", async () => {
      await setup(3);
      expect(mockUseTafsirSurah).toHaveBeenCalledWith(null, 2);
      expect(picker()).toEqual(
        expect.objectContaining({
          visible: true,
          title: "Tafsir",
          allowNone: false,
          selectedId: "",
          preferredLanguages: ["en", "en"],
        }),
      );
      expect(sheet()).toEqual(
        expect.objectContaining({
          visible: false,
          editionName: "Tafsir",
          author: "",
          direction: "ltr",
          loading: false,
          offline: false,
        }),
      );
    });

    it("keeps the ayah open after a choice (the picker's own close is swallowed once)", async () => {
      const { onClose } = await setup(3);
      await act(async () => picker().onSelect(IBN_KATHIR));
      expect(mockUpdateQuranPrefs).toHaveBeenCalledWith({ preferredTafsirId: IBN_KATHIR });
      await act(async () => picker().onClose());
      expect(onClose).not.toHaveBeenCalled();
      // A later dismiss closes the host.
      await act(async () => picker().onClose());
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes when dismissed without a choice", async () => {
      const { onClose } = await setup(3);
      await act(async () => picker().onSelect(""));
      await act(async () => picker().onClose());
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("with a tafsir chosen", () => {
    beforeEach(() => {
      mockQuranPrefs.preferredTafsirId = IBN_KATHIR;
    });

    it("shows the loading sheet while the surah's tafsir loads", async () => {
      mockQuery.isPending = true;
      await setup(3);
      expect(mockUseTafsirSurah).toHaveBeenCalledWith(IBN_KATHIR, 2);
      expect(picker().visible).toBe(false);
      expect(sheet()).toEqual(
        expect.objectContaining({ visible: true, ayah: 3, loading: true, offline: false }),
      );
      expect(sheet().editionName).not.toBe("Tafsir");
      expect(sheet().author).not.toBe("");
    });

    it("shows the ayah's tafsir text once loaded", async () => {
      mockQuery.data = { editionId: "en-al-jalalayn", ayahs: { "3": "Commentary on 2:3" } };
      await setup(3);
      expect(sheet()).toEqual(
        expect.objectContaining({ text: "Commentary on 2:3", loading: false, offline: false }),
      );
      // Credits the edition the text came from, not the chosen Ibn Kathir.
      expect(sheet().editionName).toMatch(/jalalayn/i);
    });

    it("reports offline after a failed load and retries", async () => {
      mockQuery.isError = true;
      await setup(3);
      expect(sheet().offline).toBe(true);
      await act(async () => sheet().onRetry());
      expect(mockQuery.refetch).toHaveBeenCalledTimes(1);
    });

    it("keeps cached text visible (not offline) after a failed refetch", async () => {
      mockQuery.isError = true;
      mockQuery.data = { editionId: IBN_KATHIR, ayahs: { "3": "cached" } };
      await setup(3);
      expect(sheet()).toEqual(expect.objectContaining({ offline: false, text: "cached" }));
    });

    it("is not loading while closed even if the query is pending", async () => {
      mockQuery.isPending = true;
      await setup(null);
      expect(sheet()).toEqual(expect.objectContaining({ loading: false, offline: false }));
    });

    it("closes through the host's onClose", async () => {
      const { onClose } = await setup(3);
      await act(async () => sheet().onClose());
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
