import { renderHook } from "@testing-library/react-native";

import { DEFAULT_QURAN_PREFS } from "@/db/repositories/quran-repository";
import {
  type ImlaeiTextState,
  type IndoPakPackState,
  useImlaeiText,
  useIndoPakPack,
} from "@/hooks/use-indopak-pack";
import { useQuranScript } from "@/hooks/use-quran-script";
import { INDOPAK_FONT_FAMILY } from "@/lib/indopak/config";
import { parseTanzilText } from "@/lib/indopak/imlaei";
import { quranStore } from "@/stores/quran-store";
import { buildAyah, buildIndoPakPack, buildTanzilText } from "@/test-support/fixtures/quran";

jest.mock("@/hooks/use-indopak-pack", () => ({
  useIndoPakPack: jest.fn(),
  useImlaeiText: jest.fn(),
}));

const packHook = jest.mocked(useIndoPakPack);
const imlaeiHook = jest.mocked(useImlaeiText);
const IMLAEI = parseTanzilText(buildTanzilText());
const { text } = buildIndoPakPack();
const AYAHS = [buildAyah({ surah: 2, ayah: 3 }), buildAyah({ surah: 9, ayah: 9 })];
const retry = jest.fn();

function setPack(overrides: Partial<IndoPakPackState> = {}) {
  packHook.mockReturnValue({
    available: true,
    text,
    layout: undefined,
    fontReady: true,
    loading: false,
    failed: false,
    retry,
    ...overrides,
  });
}

function setImlaei(overrides: Partial<ImlaeiTextState> = {}) {
  imlaeiHook.mockReturnValue({ text: IMLAEI, loading: false, failed: false, retry, ...overrides });
}

/** Set before each render (no subscriber yet, so no act needed). */
function chooseScript(arabicScript: "uthmani" | "indopak" | "imlaei" | undefined) {
  quranStore.setState({ prefs: { ...DEFAULT_QURAN_PREFS, arabicScript } });
}

beforeEach(() => {
  setPack();
  setImlaei();
  chooseScript("indopak");
});

afterAll(() => chooseScript("uthmani"));

describe("useQuranScript", () => {
  it("swaps in the Indo-Pak text and face once both have arrived", async () => {
    const { result } = await renderHook(() => useQuranScript());
    const [swapped, missing] = result.current.apply(AYAHS);
    // The reader draws its own ayah-end marker, so the pack's is left out.
    expect(swapped?.arabic).toBe("w2_3a w2_3b");
    // An ayah the pack lacks keeps its Uthmani text rather than going blank.
    expect(missing).toBe(AYAHS[1]);
    expect(result.current.face).toEqual(
      expect.objectContaining({ fontFamily: INDOPAK_FONT_FAMILY }),
    );
    expect(packHook).toHaveBeenLastCalledWith(null, true);
  });

  it("keeps Uthmani until the face is ready, so a page never mixes scripts", async () => {
    setPack({ fontReady: false, loading: true });
    const { result } = await renderHook(() => useQuranScript());
    expect(result.current.apply(AYAHS)).toBe(AYAHS);
    expect(result.current.face).toBeNull();
    expect(result.current.loading).toBe(true);
  });

  it("surfaces a failed download with its retry", async () => {
    setPack({ text: undefined, failed: true });
    const { result } = await renderHook(() => useQuranScript());
    expect(result.current).toEqual(expect.objectContaining({ failed: true, loading: false }));
    result.current.retry();
    expect(retry).toHaveBeenCalled();
  });

  it.each([
    ["the reader chose Uthmani", "uthmani" as const, true],
    ["the view is an Uthmani dataset (tajweed, word by word)", "indopak" as const, false],
  ])("fetches nothing and stays Uthmani when %s", async (_label, script, enabled) => {
    chooseScript(script);
    const { result } = await renderHook(() => useQuranScript(enabled));
    expect(packHook).toHaveBeenLastCalledWith(null, false);
    expect(result.current.apply(AYAHS)).toBe(AYAHS);
    expect(result.current).toEqual(
      expect.objectContaining({ face: null, loading: false, failed: false }),
    );
  });

  it("reads prefs saved before the script setting existed as Uthmani", async () => {
    chooseScript(undefined);
    const { result } = await renderHook(() => useQuranScript());
    expect(packHook).toHaveBeenLastCalledWith(null, false);
    expect(imlaeiHook).toHaveBeenLastCalledWith(false);
    expect(result.current.apply(AYAHS)).toBe(AYAHS);
  });

  describe("Imla'i", () => {
    beforeEach(() => chooseScript("imlaei"));

    it("swaps in the Tanzil Simple text, in the app's own Arabic face", async () => {
      const { result } = await renderHook(() => useQuranScript());
      const unknown = buildAyah({ surah: 200, ayah: 1 });
      const [swapped, kept] = result.current.apply([buildAyah({ surah: 2, ayah: 3 }), unknown]);
      expect(swapped?.arabic).toBe("t2_3");
      // An ayah the text lacks keeps its Uthmani text.
      expect(kept).toBe(unknown);
      expect(result.current.face).toBeNull();
      expect(imlaeiHook).toHaveBeenLastCalledWith(true);
      // The Indo-Pak pack is not fetched for Imla'i.
      expect(packHook).toHaveBeenLastCalledWith(null, false);
    });

    it("stays Uthmani while the text downloads, and surfaces a failure", async () => {
      setImlaei({ text: undefined, loading: true });
      const { result, rerender } = await renderHook(() => useQuranScript());
      expect(result.current.apply(AYAHS)).toBe(AYAHS);
      expect(result.current.loading).toBe(true);
      setImlaei({ text: undefined, failed: true });
      await rerender({});
      expect(result.current.failed).toBe(true);
    });
  });
});
