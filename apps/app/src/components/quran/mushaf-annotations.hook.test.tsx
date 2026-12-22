import type { MushafLine, MushafPageLayout } from "@munib-tracker/shared/types";
import { fireEvent, renderHook, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Text } from "react-native";
import { ayahsOnLayout, useMushafAnnotations } from "@/components/quran/mushaf-annotations";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { annotationSwatch, annotationTint } from "@/lib/quran-notes/annotation-colors";
import type { PageWordMap, PageWordToken } from "@/lib/quran-notes/mushaf-word-spans";
import type { AyahAnnotation } from "@/lib/quran-notes/reader-annotations";
import { buildMushafTextLine } from "@/test-support/fixtures/quran";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme, ThemeWrapper } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

/** Ayah count per surah for the mocked `getSurahAyahs`. */
const AYAH_COUNTS: Record<number, number> = { 1: 7, 2: 3, 3: 5 };
jest.mock("@/lib/quran", () => ({
  getSurahAyahs: (surah: number) =>
    Array.from({ length: AYAH_COUNTS[surah] ?? 0 }, (_, i) => ({
      arabic: `text ${surah}:${i + 1}`,
    })),
}));

let mockIndex: { live: unknown[]; byAyah: Record<string, unknown[]> } = { live: [], byAyah: {} };
jest.mock("@/stores/quran-notes-store", () => ({
  ...jest.requireActual("@/stores/quran-notes-store"),
  useQuranNotesIndex: () => mockIndex,
}));

let mockAnnotations: Record<string, AyahAnnotation> = {};
const mockResolve = jest.fn((_notes: unknown, ayah: number, _text: string) => {
  void ayah;
  return undefined as unknown as AyahAnnotation;
});
jest.mock("@/lib/quran-notes/reader-annotations", () => ({
  ...jest.requireActual("@/lib/quran-notes/reader-annotations"),
  resolveAyahAnnotation: (notes: unknown, ayah: number, text: string) =>
    mockResolve(notes, ayah, text),
}));

let mockMap: PageWordMap = { lines: {}, wordExact: true };
jest.mock("@/lib/quran-notes/mushaf-word-spans", () => ({
  mapPageWords: () => mockMap,
}));

let mockFineHover = false;
jest.mock("@/hooks/use-fine-pointer-hover", () => ({
  useFinePointerHover: () => mockFineHover,
}));

const mockHandlers = {
  onPress: jest.fn(),
  onLongPress: jest.fn(),
  onPointerEnter: jest.fn(),
  onPointerLeave: jest.fn(),
  onFocus: jest.fn(),
  onBlur: jest.fn(),
};
const mockNoteHintHandlers = jest.fn((_ref: unknown, _fine: boolean) => mockHandlers);
jest.mock("@/components/quran/note-hints", () => ({
  ...jest.requireActual("@/components/quran/note-hints"),
  noteHintHandlers: (ref: unknown, fine: boolean) => mockNoteHintHandlers(ref, fine),
}));

function annotation(overrides: Partial<AyahAnnotation> = {}): AyahAnnotation {
  return {
    color: null,
    wordSpans: [],
    hasNote: false,
    latestNoteId: null,
    ayahNoteIds: [],
    ...overrides,
  };
}

function text(verseRange: string | undefined): MushafLine {
  return buildMushafTextLine({ verseRange });
}

function layout(lines: MushafLine[]): MushafPageLayout {
  return { page: 1, lines };
}

const token = (overrides: Partial<PageWordToken>): PageWordToken => ({
  text: "w",
  surah: 1,
  ayah: 1,
  word: 0,
  end: false,
  ...overrides,
});

/** Seeds the notes index + resolved annotation for each `surah:ayah` key. */
function seed(entries: Record<string, AyahAnnotation>) {
  mockAnnotations = entries;
  mockIndex = {
    live: Object.keys(entries).length ? [{}] : [],
    byAyah: Object.fromEntries(Object.keys(entries).map((key) => [key, [{ key }]])),
  };
  mockResolve.mockImplementation((notes, _ayah, _text) => {
    const key = (notes as Array<{ key: string }>)[0]?.key ?? "";
    return mockAnnotations[key] ?? annotation();
  });
}

async function hook(page: MushafPageLayout, enabled = true, wordMap?: PageWordMap) {
  const { result } = await renderHook(() => useMushafAnnotations(1, page, enabled, wordMap), {
    wrapper: ThemeWrapper,
  });
  return result.current;
}

async function themeColors() {
  const { result } = await renderHook(() => useThemeTokens(), { wrapper: ThemeWrapper });
  return result.current;
}

async function renderGlyphs(nodes: ReactNode) {
  await renderWithTheme(<Text testID="line">{nodes}</Text>);
}

describe("ayahsOnLayout", () => {
  it("lists each ayah once, across lines and surah boundaries", () => {
    const refs = ayahsOnLayout(
      layout([
        { type: "surah_name", surah: 1, text: "x" },
        text(undefined),
        text("1:6-3:2"),
        text("2:2"),
      ]),
    );
    expect(refs.map((r) => `${r.surah}:${r.ayah}`)).toEqual([
      "1:6",
      "1:7",
      "2:1",
      "2:2",
      "2:3",
      "3:1",
      "3:2",
    ]);
  });

  it.each(["x:1", "1:x", "1:1-x:2", "1:1-1:x", "0:1"])("skips a malformed range %s", (range) => {
    expect(ayahsOnLayout(layout([text(range)]))).toEqual([]);
  });
});

describe("useMushafAnnotations", () => {
  beforeEach(() => {
    seed({});
    mockMap = { lines: {}, wordExact: true };
    mockFineHover = false;
    mockNoteHintHandlers.mockClear();
    for (const fn of Object.values(mockHandlers)) fn.mockClear();
  });

  it("is null when disabled or with no notes at all", async () => {
    seed({ "1:1": annotation({ color: "gold" }) });
    expect(await hook(layout([text("1:1")]), false)).toBeNull();
    seed({});
    expect(await hook(layout([text("1:1")]))).toBeNull();
  });

  it("is null when no ayah on the page carries an annotation", async () => {
    seed({ "1:1": annotation(), "2:1": annotation({ color: "gold" }) });
    expect(await hook(layout([text("1:1")]))).toBeNull();
  });

  it("resolves an ayah missing from the bundle against empty text", async () => {
    seed({ "1:9": annotation({ color: "gold" }) });
    expect(await hook(layout([text("1:9")]))).not.toBeNull();
    expect(mockResolve).toHaveBeenCalledWith(expect.anything(), 9, "");
  });

  it("maps notes through a word map the caller passes (another print's page)", async () => {
    seed({ "1:2": annotation({ color: "rose" }) });
    // The Madani map says word-exact; the given map (another print) falls back to line tints.
    const render = await hook(layout([text("1:2")]), true, { lines: {}, wordExact: false });
    expect(render?.lineLevelNotes).toBe(true);
    expect(render?.lineTint(0)).toBe(annotationTint("rose", false));
  });

  describe("fallback page (D24)", () => {
    beforeEach(() => {
      mockMap = { lines: {}, wordExact: false };
    });

    it("tints whole lines carrying a highlighted ayah", async () => {
      seed({
        "1:2": annotation({ color: "rose" }),
        "1:3": annotation({ hasNote: true, latestNoteId: "n3" }),
      });
      const render = await hook(
        layout([{ type: "basmala", glyphs: "x" }, text(undefined), text("1:2"), text("1:3")]),
      );
      if (!render) throw new Error("expected annotations");
      expect(render.lineLevelNotes).toBe(true);
      expect(render.renderLineGlyphs(2)).toBeNull();
      expect(render.lineTint(0)).toBeNull();
      expect(render.lineTint(1)).toBeNull();
      expect(render.lineTint(9)).toBeNull();
      expect(render.lineTint(2)).toBe(annotationTint("rose", false));
      expect(render.lineTint(3)).toBeNull();
    });

    it("finds the first written note on a line, underlined in its colour or accent", async () => {
      seed({
        "1:1": annotation({ hasNote: true, latestNoteId: null }),
        "1:2": annotation({ hasNote: true, latestNoteId: "n2", color: "blue" }),
        "1:3": annotation({ hasNote: true, latestNoteId: "n3" }),
        "1:4": annotation({ color: "gold" }),
      });
      const render = await hook(
        layout([text("1:1-1:2"), text("1:3"), text("1:4"), { type: "basmala", glyphs: "x" }]),
      );
      if (!render) throw new Error("expected annotations");
      const { colors } = await themeColors();
      expect(render.lineNote(0)).toEqual({
        surah: 1,
        ayah: 2,
        noteId: "n2",
        underline: annotationSwatch("blue", colors.card),
      });
      expect(render.lineNote(1)).toEqual({
        surah: 1,
        ayah: 3,
        noteId: "n3",
        underline: colors.accentText,
      });
      expect(render.lineNote(2)).toBeNull();
      expect(render.lineNote(3)).toBeNull();
    });
  });

  describe("word-exact page", () => {
    const span = (start: number, end: number, extra: Partial<AyahAnnotation["wordSpans"][0]>) => ({
      start,
      end,
      color: null,
      noteId: "span",
      hasNote: false,
      ...extra,
    });

    function seedLine() {
      seed({
        "1:1": annotation({
          color: "gold",
          hasNote: true,
          latestNoteId: "latest",
          ayahNoteIds: [],
          wordSpans: [
            span(0, 1, { color: "blue", noteId: "blue-span" }),
            span(2, 3, { color: null, noteId: "note-span", hasNote: true }),
          ],
        }),
        "1:2": annotation({ hasNote: true, ayahNoteIds: ["ayah-note"], latestNoteId: "x" }),
        "1:3": annotation({ hasNote: true, ayahNoteIds: [], latestNoteId: null }),
      });
      mockMap = {
        wordExact: true,
        lines: {
          0: [
            token({ text: "a", word: 0 }),
            token({ text: "b", word: 1 }),
            token({ text: "c", word: 2 }),
            token({ text: "d", word: 3 }),
            token({ text: "e", word: 4 }),
            token({ text: "۝1", word: null, end: true }),
            token({ text: "f", ayah: 2, word: 0 }),
            token({ text: "۝2", ayah: 2, word: null, end: true }),
            token({ text: "۝3", ayah: 3, word: null, end: true }),
            token({ text: "?", surah: null, ayah: null, word: null }),
          ],
          1: [token({ text: "plain", ayah: 7 })],
        },
      };
    }

    it("renders nothing for lines without annotated tokens", async () => {
      seedLine();
      const render = await hook(layout([text("1:1-1:3"), text("1:7")]));
      if (!render) throw new Error("expected annotations");
      expect(render.lineLevelNotes).toBe(false);
      expect(render.lineTint(0)).toBeNull();
      expect(render.renderLineGlyphs(1)).toBeNull();
      expect(render.renderLineGlyphs(5)).toBeNull();
    });

    it("draws tint runs, note underlines and hints per glyph token", async () => {
      seedLine();
      const render = await hook(layout([text("1:1-1:3")]));
      if (!render) throw new Error("expected annotations");
      await renderGlyphs(render.renderLineGlyphs(0));

      // Word spans win over the whole-ayah colour; uncovered words take the ayah colour.
      const tintOf = (id: string) =>
        flattenStyle(screen.getByTestId(id).props.style).backgroundColor;
      expect(tintOf("mushaf-word-tint-1:1:0")).toBe(annotationTint("blue", false));
      expect(tintOf("mushaf-word-tint-1:1:1")).toBe(annotationTint("blue", false));
      expect(tintOf("mushaf-word-tint-1:1:4")).toBe(annotationTint("gold", false));
      expect(tintOf("mushaf-word-tint-1:1:end")).toBe(annotationTint("gold", false));
      // A colourless written span still uses the ayah colour as its band.
      expect(tintOf("mushaf-word-tint-1:1:2")).toBe(annotationTint("gold", false));

      // The noted span carries the hint + underline.
      const noted = screen.getByTestId("mushaf-word-tint-1:1:2");
      expect(flattenStyle(noted.props.style).textDecorationLine).toBe("underline");
      expect(noted.props.accessibilityHint).toBe(
        "Tap to preview the note. Long-press for more actions.",
      );
      expect(mockNoteHintHandlers).toHaveBeenCalledWith(
        { surah: 1, ayah: 1, noteId: "note-span" },
        false,
      );
      await fireEvent.press(noted);
      expect(mockHandlers.onPress).toHaveBeenCalled();
      // Words without a written span have no hint.
      expect(screen.getByTestId("mushaf-word-tint-1:1:0").props.accessibilityHint).toBeUndefined();

      // End markers: the ayah note (or nothing when it has no id).
      expect(screen.getByTestId("mushaf-word-note-1:2:end").props.accessibilityHint).toBe(
        "Tap to preview the note. Long-press for more actions.",
      );
      expect(mockNoteHintHandlers).toHaveBeenCalledWith(
        { surah: 1, ayah: 2, noteId: "ayah-note" },
        false,
      );
      expect(screen.queryByTestId("mushaf-word-note-1:3:end")).toBeNull();
      expect(screen.getByText("۝3")).toBeTruthy();
      expect(screen.getByText("?")).toBeTruthy();
    });

    it("joins the gap before a word into a run of the same colour or note", async () => {
      seedLine();
      const render = await hook(layout([text("1:1-1:3")]));
      if (!render) throw new Error("expected annotations");
      await renderGlyphs(render.renderLineGlyphs(0));
      const gaps = screen.getAllByText(" ").map((node) => flattenStyle(node.props.style));
      // gap before b (blue run), c (blue→gold: none), d (gold run + same note), e (gold run).
      expect(gaps[0].backgroundColor).toBe(annotationTint("blue", false));
      expect(gaps[1].backgroundColor).toBeUndefined();
      expect(gaps[2].backgroundColor).toBe(annotationTint("gold", false));
      expect(gaps[2].textDecorationLine).toBe("underline");
      expect(gaps[3].textDecorationLine).toBeUndefined();
    });

    it("uses the note colour as the underline swatch when the span has one", async () => {
      seed({
        "1:1": annotation({
          hasNote: true,
          latestNoteId: "n",
          wordSpans: [span(0, 0, { color: "rose", noteId: "rose-note", hasNote: true })],
        }),
      });
      mockMap = { wordExact: true, lines: { 0: [token({ word: 0, text: "a" })] } };
      const render = await hook(layout([text("1:1")]));
      if (!render) throw new Error("expected annotations");
      const { colors } = await themeColors();
      await renderGlyphs(render.renderLineGlyphs(0));
      const style = flattenStyle(screen.getByTestId("mushaf-word-tint-1:1:0").props.style);
      expect(style.textDecorationColor).toBe(annotationSwatch("rose", colors.card));
    });

    it("draws a noted, uncoloured word with only the note test id", async () => {
      seed({
        "1:1": annotation({
          hasNote: true,
          latestNoteId: "n",
          wordSpans: [span(0, 0, { color: null, noteId: "plain-note", hasNote: true })],
        }),
      });
      mockMap = { wordExact: true, lines: { 0: [token({ word: 0, text: "a" })] } };
      const render = await hook(layout([text("1:1")]));
      if (!render) throw new Error("expected annotations");
      await renderGlyphs(render.renderLineGlyphs(0));
      expect(screen.getByTestId("mushaf-word-note-1:1:0")).toBeTruthy();
    });

    it("falls back to the newest note on an end marker without whole-ayah notes", async () => {
      seed({ "1:1": annotation({ hasNote: true, latestNoteId: "newest", ayahNoteIds: [] }) });
      mockMap = { wordExact: true, lines: { 0: [token({ word: null, end: true, text: "۝" })] } };
      const render = await hook(layout([text("1:1")]));
      if (!render) throw new Error("expected annotations");
      await renderGlyphs(render.renderLineGlyphs(0));
      expect(screen.getByTestId("mushaf-word-note-1:1:end")).toBeTruthy();
      expect(mockNoteHintHandlers).toHaveBeenCalledWith(
        { surah: 1, ayah: 1, noteId: "newest" },
        false,
      );
    });

    it("speaks the open-on-click hint with a fine pointer", async () => {
      mockFineHover = true;
      seed({ "1:1": annotation({ hasNote: true, ayahNoteIds: ["a"], latestNoteId: "a" }) });
      mockMap = { wordExact: true, lines: { 0: [token({ word: null, end: true, text: "۝" })] } };
      const render = await hook(layout([text("1:1")]));
      if (!render) throw new Error("expected annotations");
      await renderGlyphs(render.renderLineGlyphs(0));
      expect(screen.getByTestId("mushaf-word-note-1:1:end").props.accessibilityHint).toBe(
        "Opens the note",
      );
      expect(mockNoteHintHandlers).toHaveBeenCalledWith(expect.anything(), true);
    });

    it("adds the web pointer + keyboard hint props on web", async () => {
      const restore = setPlatform({ OS: "web" });
      try {
        mockFineHover = true;
        seed({ "1:1": annotation({ hasNote: true, ayahNoteIds: ["a"], latestNoteId: "a" }) });
        mockMap = {
          wordExact: true,
          lines: { 0: [token({ word: null, end: true, text: "۝" })] },
        };
        const render = await hook(layout([text("1:1")]));
        if (!render) throw new Error("expected annotations");
        await renderGlyphs(render.renderLineGlyphs(0));
        const marker = screen.getByTestId("mushaf-word-note-1:1:end");
        expect(marker.props.focusable).toBe(true);
        expect(flattenStyle(marker.props.style).cursor).toBe("pointer");
        expect(flattenStyle(marker.props.style).textDecorationStyle).toBe("dotted");
      } finally {
        restore();
      }
    });

    it("draws notes without hints on TV", async () => {
      const restore = setPlatform({ isTV: true });
      try {
        seed({ "1:1": annotation({ hasNote: true, ayahNoteIds: ["a"], latestNoteId: "a" }) });
        mockMap = {
          wordExact: true,
          lines: { 0: [token({ word: null, end: true, text: "۝" })] },
        };
        const render = await hook(layout([text("1:1")]));
        if (!render) throw new Error("expected annotations");
        await renderGlyphs(render.renderLineGlyphs(0));
        const marker = screen.getByTestId("mushaf-word-note-1:1:end");
        expect(marker.props.accessibilityHint).toBeUndefined();
        expect(mockNoteHintHandlers).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });
  });
});
