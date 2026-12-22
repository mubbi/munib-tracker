import type { PackLayout, PackText } from "@munib-tracker/shared/types";
import { fireEvent, type ReactTestInstance, screen, within } from "@testing-library/react-native";

import { IndoPakPageRenderer } from "@/components/quran/indopak-page-renderer";
import i18n from "@/i18n";
import { INDOPAK_FONT_FAMILY, PACK_FACE_FAMILY } from "@/lib/indopak/config";
import { indoPakAyahText, lineText, lineWords } from "@/lib/indopak/layout";
import { annotationTint } from "@/lib/quran-notes/annotation-colors";
import { type AyahAnnotation, resolveAyahAnnotation } from "@/lib/quran-notes/reader-annotations";
import { useIsRTL } from "@/lib/rtl";
import { useQuranNotesIndex } from "@/stores/quran-notes-store";
import { defined } from "@/test-support/assert";
import { buildIndoPakPack } from "@/test-support/fixtures/quran";
import { usePlatform } from "@/test-support/platform";
import { resetRecitation, setRecitation } from "@/test-support/recitation-follow";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

// Notes: a gold highlight on 2:3 (the real resolver is covered in reader-annotations tests).
jest.mock("@/stores/quran-notes-store", () => ({ useQuranNotesIndex: jest.fn() }));
jest.mock("@/lib/quran-notes/reader-annotations", () => ({
  resolveAyahAnnotation: jest.fn(),
  ayahTintColor: (annotation: { color: string | null }) => annotation.color,
}));
jest.mock("@/lib/rtl", () => require("@/test-support/mocks/rtl").rtlMock);
const notesIndex = jest.mocked(useQuranNotesIndex);
const NO_NOTES = { live: [], byAyah: {} } as unknown as ReturnType<typeof useQuranNotesIndex>;

const { text, layout } = buildIndoPakPack();
const PAGE_TWO = defined(layout.pages[1], "page 2");
const line = (index: number) => defined(PAGE_TWO[index], `line ${index}`);
const lineContent = (index: number) => lineText(text, line(index));
/** A line's printed words, number marker included, in reading order. */
const printedWords = (index: number) => lineContent(index).split(" ");
const background = (word: string) =>
  flattenStyle(screen.getByText(word).props.style).backgroundColor;

/** The nearest ancestor with a `justifyContent` (a line's word row). */
function wordRowOf(word: string): Record<string, unknown> {
  let node: ReactTestInstance | null = screen.getByText(word);
  while (node && !flattenStyle(node.props.style)?.justifyContent) node = node.parent;
  return flattenStyle(defined(node, `row of ${word}`).props.style);
}

const GOLD: AyahAnnotation = {
  color: "gold",
  wordSpans: [],
  hasNote: true,
  latestNoteId: "note-1",
  ayahNoteIds: ["note-1"],
};

/** Notes on these ayahs (the mocked resolver gives each a gold highlight). */
const notesOn = (...keys: string[]) =>
  ({
    live: [{}],
    byAyah: Object.fromEntries(keys.map((key) => [key, [{}]])),
  }) as unknown as ReturnType<typeof useQuranNotesIndex>;

/**
 * A one-page print, `linesPerPage` 4 so the page is full: an unknown surah's
 * banner, a basmala the text lacks (no 1:1), a line whose range doesn't parse,
 * and 1:99 — an ayah past the bundled Al-Fatiha — after a word no ayah holds.
 */
const ODD_TEXT: PackText = {
  version: 1,
  words: ["loose", "w1_99", "99"],
  ayahs: [[1, 99, 2, 2, 3]],
};
const ODD_LAYOUT: PackLayout = {
  ...layout,
  linesPerPage: 4,
  pages: [
    [
      { t: "s", s: 999 },
      { t: "b" },
      { t: "a", w: [1, 1], r: "??" },
      { t: "a", w: [1, 3], r: "1:99-1:99" },
    ],
  ],
};

beforeEach(() => {
  resetRecitation();
  notesIndex.mockReturnValue(NO_NOTES);
  jest.mocked(useIsRTL).mockReturnValue(false);
  jest.mocked(resolveAyahAnnotation).mockReturnValue(GOLD);
});

type RendererProps = Partial<Parameters<typeof IndoPakPageRenderer>[0]>;

async function renderPage(props: RendererProps = {}) {
  const onAyahPress = jest.fn();
  const view = await renderWithTheme(
    <IndoPakPageRenderer
      layout={layout}
      text={text}
      page={2}
      fontReady
      onAyahPress={onAyahPress}
      {...props}
    />,
  );
  return { onAyahPress, view };
}

describe("IndoPakPageRenderer", () => {
  it("prints the banner, the basmala and every word of each text line", async () => {
    await renderPage();
    expect(screen.getByText(defined(indoPakAyahText(text, 1, 1), "basmala"))).toBeTruthy();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);
    [2, 3, 4].forEach((index, button) => {
      const row = within(defined(buttons[button], `line ${index}`));
      for (const word of printedWords(index)) expect(row.getByText(word)).toBeTruthy();
    });
    // Screen readers get the whole line with its first ayah.
    expect(
      screen.getByLabelText(`${i18n.t("quran.ayahRef", { surah: 2, ayah: 4 })}, ${lineContent(4)}`),
    ).toBeTruthy();
  });

  it("opens the first ayah that starts on a tapped line", async () => {
    const { onAyahPress } = await renderPage();
    await fireEvent.press(screen.getByText("w2_5a"));
    expect(onAyahPress).toHaveBeenCalledWith(2, 4);
  });

  it("highlights the line holding the active ayah", async () => {
    await renderPage({ highlightAyah: { surah: 2, ayah: 2 } });
    const backgrounds = screen
      .getAllByRole("button")
      .map((line) => flattenStyle(line.props.style).backgroundColor);
    // Unlit lines keep the pressable's resting tint; only 2:1-2:2 takes the highlight.
    expect(backgrounds[1]).toBe(backgrounds[2]);
    expect(backgrounds[0]).not.toBe(backgrounds[1]);
  });

  it("keeps the banner and holds the text while the face loads", async () => {
    await renderPage({ fontReady: false });
    expect(screen.getByText(i18n.t("quran.loadingMushafFont"))).toBeTruthy();
    expect(screen.queryByText("w2_1a")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("offers a retry when the face could not be fetched", async () => {
    const onRetryFont = jest.fn();
    await renderPage({ fontReady: false, fontFailed: true, onRetryFont });
    await fireEvent.press(screen.getByText(i18n.t("common.tryAgain")));
    expect(onRetryFont).toHaveBeenCalledTimes(1);
  });

  it("sizes the page from its widest line and spreads full lines word by word", async () => {
    await renderPage();
    await fireEvent(screen.getByTestId("indopak-lines"), "layout", {
      nativeEvent: { layout: { width: 300, height: 600 } },
    });
    const widths: Record<number, number> = { 2: 150, 3: 60, 4: 140 };
    for (const [index, width] of Object.entries(widths)) {
      // The hidden measuring pass lays each line out word by word, with the drawn gap.
      const measure = screen.getByTestId(`mushaf-measure-${index}`, {
        includeHiddenElements: true,
      });
      expect(flattenStyle(measure.props.style).columnGap).toBeCloseTo(20 * 0.22);
      for (const word of printedWords(Number(index))) {
        expect(within(measure).getByText(word, { includeHiddenElements: true })).toBeTruthy();
      }
      await fireEvent(measure, "layout", { nativeEvent: { layout: { width, height: 40 } } });
    }

    // Full lines spread their words flush; the short line keeps natural gaps, centered.
    expect(wordRowOf("w2_1a").justifyContent).toBe("space-between");
    expect(wordRowOf("w2_5b").justifyContent).toBe("space-between");
    expect(wordRowOf("w2_3a").justifyContent).toBe("center");
    // 300 × 0.985 / 150 × 20 → 39, for every word of the page.
    expect(flattenStyle(screen.getByText("w2_3a").props.style).fontSize).toBe(39);
    expect(flattenStyle(screen.getByText("w2_1a").props.style).fontSize).toBe(39);
  });

  it("marks the recited word while its ayah plays", async () => {
    await renderPage();
    expect(screen.queryByTestId("recited-word")).toBeNull();
    // Two words over 6 s, evenly split: 4 s in is the second word.
    await setRecitation({ ayahKey: "2:4", reciting: true, position: 4, duration: 6 });
    expect(screen.getByTestId("recited-word")).toHaveTextContent("w2_4b");
    expect(lineWords(text, line(4))).toContain("w2_4b");
  });

  it("ignores a recitation of an ayah on another page", async () => {
    await renderPage();
    await setRecitation({ ayahKey: "1:2", reciting: true, position: 1, duration: 6 });
    expect(screen.queryByTestId("recited-word")).toBeNull();
  });

  it("tints the words of an ayah with a highlighted note", async () => {
    notesIndex.mockReturnValue({
      live: [{}],
      byAyah: { "2:3": [{}] },
    } as unknown as ReturnType<typeof useQuranNotesIndex>);
    await renderPage();
    const tint = annotationTint("gold", false);
    expect(background("w2_3a")).toBe(tint);
    expect(background("w2_3b")).toBe(tint);
    expect(background("w2_4a")).toBeUndefined();
  });

  it("draws in the print's own face, and in Nastaleeq for a script without one", async () => {
    await renderPage({ layout: { ...layout, script: "dk-indopak" } });
    expect(flattenStyle(screen.getByText("w2_1a").props.style).fontFamily).toBe(
      PACK_FACE_FAMILY["dk-indopak"],
    );
    await renderPage({ layout: { ...layout, script: "qpc-v1" } });
    expect(flattenStyle(screen.getByText("w2_1a").props.style).fontFamily).toBe(
      INDOPAK_FONT_FAMILY,
    );
  });

  it("lays a full page out slot by slot, and copes with what the pack lacks", async () => {
    const { onAyahPress } = await renderPage({ layout: ODD_LAYOUT, text: ODD_TEXT, page: 1 });
    expect(flattenStyle(screen.getByTestId("indopak-lines").props.style).justifyContent).toBe(
      "space-between",
    );
    const [unparsed, ayah] = screen.getAllByRole("button");
    // A line with no readable range: no ayah reference, no hint, and a tap opens nothing.
    expect(unparsed?.props.accessibilityLabel).toBe("loose");
    expect(unparsed?.props.accessibilityHint).toBeUndefined();
    await fireEvent.press(defined(unparsed, "unparsed line"));
    expect(onAyahPress).not.toHaveBeenCalled();
    expect(ayah?.props.accessibilityLabel).toBe(
      `${i18n.t("quran.ayahRef", { surah: 1, ayah: 99 })}, loose w1_99 99`,
    );
  });

  it("offers no tap hint when nothing opens an ayah", async () => {
    await renderPage({ onAyahPress: undefined });
    const [first] = screen.getAllByRole("button");
    expect(first?.props.accessibilityHint).toBeUndefined();
  });

  it("tints only words of a noted ayah that resolves to a colour", async () => {
    notesIndex.mockReturnValue(notesOn("1:99"));
    await renderPage({ layout: ODD_LAYOUT, text: ODD_TEXT, page: 1 });
    // A word outside every ayah never takes a tint; 1:99 has no bundled text but still tints.
    expect(background("w1_99")).toBe(annotationTint("gold", false));
    expect(
      screen.getAllByText("loose").map((node) => flattenStyle(node.props.style).backgroundColor),
    ).toEqual([undefined, undefined]);
  });

  it("leaves an ayah untinted when its note carries no highlight colour", async () => {
    jest.mocked(resolveAyahAnnotation).mockReturnValue({ ...GOLD, color: null });
    notesIndex.mockReturnValue(notesOn("2:3"));
    await renderPage();
    expect(background("w2_3a")).toBeUndefined();
  });

  it("is an empty page past the print's last page", async () => {
    await renderPage({ page: 9 });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("runs words right to left in an RTL interface too", async () => {
    jest.mocked(useIsRTL).mockReturnValue(true);
    await renderPage();
    expect(wordRowOf("w2_1a").flexDirection).toBe("row");
  });

  it("keeps the retry inert when the reader gave no retry handler", async () => {
    await renderPage({ fontReady: false, fontFailed: true });
    await fireEvent.press(screen.getByText(i18n.t("common.tryAgain")));
    expect(screen.getByText(i18n.t("common.tryAgain"))).toBeTruthy();
  });
});

describe("IndoPakPageRenderer on TV", () => {
  usePlatform({ isTV: true });
  const focused = () =>
    screen.getAllByRole("button").map((button) => button.props.hasTVPreferredFocus === true);

  it.each([
    ["the first text line", "first" as const, [true, false, false]],
    ["the line holding the target ayah", { surah: 2, ayah: 5 }, [false, false, true]],
    ["the first text line when the ayah is elsewhere", { surah: 1, ayah: 3 }, [true, false, false]],
  ])("asks D-pad focus for %s", async (_label, tvFocusTarget, expected) => {
    await renderPage({ tvFocusTarget });
    expect(focused()).toEqual(expected);
  });

  it("asks no focus without a target, or on a page with no text line", async () => {
    await renderPage();
    expect(focused()).toEqual([false, false, false]);
    const bannerOnly: PackLayout = { ...layout, pages: [[{ t: "s", s: 1 }]] };
    await renderPage({ layout: bannerOnly, page: 1, tvFocusTarget: "first" });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
