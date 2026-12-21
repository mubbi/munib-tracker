import type { PackLayout, PackText } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { PackPageRenderer } from "@/components/quran/pack-page-renderer";
import { useGlyphPageFont } from "@/hooks/use-glyph-page-font";
import { useQcfPageFont } from "@/hooks/use-qcf-page-font";
import i18n from "@/i18n";
import { getSurahAyahs } from "@/lib/quran";
import { defined } from "@/test-support/assert";
import { buildIndoPakPack } from "@/test-support/fixtures/quran";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/hooks/use-qcf-page-font", () => ({ useQcfPageFont: jest.fn() }));
jest.mock("@/hooks/use-glyph-page-font", () => ({ useGlyphPageFont: jest.fn() }));

const v2Font = jest.mocked(useQcfPageFont);
const glyphFont = jest.mocked(useGlyphPageFont);
const FONT = { ready: true, failed: false, retry: () => {}, basmalaFontFamily: "QCF_BSML" };

beforeEach(() => {
  v2Font.mockReturnValue({ ...FONT, fontFamily: "QCF_P002" });
  glyphFont.mockReturnValue({ ...FONT, fontFamily: "QPC1_P2" });
});

async function renderPack(pack: ReturnType<typeof buildIndoPakPack>, page = 2) {
  const onAyahPress = jest.fn();
  await renderWithTheme(
    <PackPageRenderer
      layout={pack.layout}
      text={pack.text}
      page={page}
      fontReady
      onAyahPress={onAyahPress}
    />,
  );
  return { onAyahPress };
}

describe("PackPageRenderer", () => {
  it("draws an Indo-Pak print as Unicode word rows", async () => {
    await renderPack(buildIndoPakPack());
    expect(screen.getByTestId("indopak-lines")).toBeTruthy();
    expect(screen.getByText("w2_1a")).toBeTruthy();
    expect(glyphFont).not.toHaveBeenCalled();
  });

  describe("a glyph print (QPC V1)", () => {
    const pack = buildIndoPakPack({ id: "madani-v1", script: "qpc-v1" });

    it("draws through the Madani renderer with the print's own page font", async () => {
      await renderPack(pack);
      expect(screen.queryByTestId("indopak-lines")).toBeNull();
      expect(screen.getByTestId("mushaf-lines")).toBeTruthy();
      // Page 2 opens Al-Baqarah with a basmala: its glyphs need the basmala font too.
      expect(glyphFont).toHaveBeenCalledWith("qpc-v1", 2, true);
      // The default V2 page font stays unloaded.
      expect(v2Font).toHaveBeenCalledWith(2, true, false);
    });

    it("gives screen readers the Uthmani text of the ayahs a line starts", async () => {
      await renderPack(pack);
      const uthmani = defined(getSurahAyahs(2)[2], "2:3").arabic;
      expect(screen.getByLabelText(new RegExp(uthmani))).toBeTruthy();
    });

    it("reads only the reference for an ayah the bundled text lacks", async () => {
      // 1:99 is past the bundled Al-Fatiha.
      const text: PackText = { version: 1, words: ["g1", "g2", "g3"], ayahs: [[1, 99, 1, 2, 3]] };
      const layout: PackLayout = {
        ...pack.layout,
        pages: [[{ t: "a", w: [1, 3], r: "1:99-1:99" }]],
      };
      await renderPack({ layout, text }, 1);
      const [line] = screen.getAllByRole("button");
      expect(line?.props.accessibilityLabel).toBe(i18n.t("quran.ayahRef", { surah: 1, ayah: 99 }));
    });

    it("opens the ayah of a tapped line", async () => {
      const { onAyahPress } = await renderPack(pack);
      const [, thirdAyahLine] = screen.getAllByRole("button");
      await fireEvent.press(defined(thirdAyahLine, "2:3 line"));
      expect(onAyahPress).toHaveBeenCalledWith(2, 3);
    });
  });
});
