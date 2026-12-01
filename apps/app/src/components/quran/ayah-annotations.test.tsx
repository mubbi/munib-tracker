import type { TajweedSegment } from "@munib-tracker/shared/types";
import { hashAyahText } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, renderHook, screen } from "@testing-library/react-native";

import {
  AnnotatedAyahText,
  AyahNoteActions,
  AyahNoteMarker,
  usePageAyahHints,
} from "@/components/quran/ayah-annotations";
import { ContextMenu } from "@/components/ui/context-menu";
import { DB_KEYS } from "@/db/keys";
import { writeJSON } from "@/db/store";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { getSurahAyahs } from "@/lib/quran";
import { annotationSwatch, annotationTint } from "@/lib/quran-notes/annotation-colors";
import {
  openQuranNoteEditor,
  openQuranNotePeek,
  quranNotesStore,
} from "@/stores/quran-notes-store";
import { lastProps } from "@/test-support/mock-calls";
import { setPlatform } from "@/test-support/platform";
import { resetRecitation, setRecitation } from "@/test-support/recitation-follow";
import { renderWithTheme, ThemeWrapper } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/stores/quran-notes-store", () => ({
  ...jest.requireActual("@/stores/quran-notes-store"),
  openQuranNoteEditor: jest.fn(),
  openQuranNotePeek: jest.fn(),
}));

jest.mock("@/components/ui/context-menu", () => ({
  ContextMenu: jest.fn(({ children }: { children: unknown }) => children),
}));

let mockLabelOverride: "actual" | null = "actual";
let mockStringIcons = false;
jest.mock("@/components/quran/note-hints", () => {
  const actual = jest.requireActual("@/components/quran/note-hints");
  return {
    ...actual,
    useNoteActions: () => {
      const actions = actual.useNoteActions();
      return mockStringIcons
        ? actions.map((action: { icon: unknown }) => ({ ...action, icon: "note" }))
        : actions;
    },
    useNoteHintLabel: (surah: number, ayah: number) => {
      const label = actual.useNoteHintLabel(surah, ayah);
      return mockLabelOverride === "actual" ? label : null;
    },
  };
});

let mockRtl = false;
jest.mock("@/lib/rtl", () => ({
  ...jest.requireActual("@/lib/rtl"),
  useIsRTL: () => mockRtl,
}));

const AYAH_TEXT = getSurahAyahs(1)[1]?.arabic ?? "";
const TAJWEED: TajweedSegment[] = [{ text: AYAH_TEXT }];

async function save(body: string, extra: Record<string, unknown> = {}) {
  await act(async () => {
    await quranNotesStore.getState().save({ surah: 1, ayah: 2, body, tags: [], ...extra });
  });
}

async function theme() {
  const { result } = await renderHook(() => useThemeTokens(), { wrapper: ThemeWrapper });
  return result.current;
}

const spanExtra = (extra: Record<string, unknown> = {}) => ({
  words: { start: 1, end: 2 },
  textHash: hashAyahText(AYAH_TEXT),
  ...extra,
});

beforeEach(async () => {
  jest.mocked(openQuranNoteEditor).mockClear();
  jest.mocked(openQuranNotePeek).mockClear();
  jest.mocked(ContextMenu).mockClear();
  mockLabelOverride = "actual";
  mockStringIcons = false;
  mockRtl = false;
  await AsyncStorage.clear();
  await act(async () => {
    await quranNotesStore.getState().load();
  });
});

describe("AyahNoteMarker", () => {
  it("wraps the glyph in the iOS context menu and routes its actions", async () => {
    await save("Reflection");
    await renderWithTheme(<AyahNoteMarker surah={1} ayah={2} ayahText={AYAH_TEXT} />);
    const menu = lastProps(jest.mocked(ContextMenu));
    expect(menu.title).toBe("My note");
    expect(menu.actions.map((a) => a.id)).toEqual(["open", "highlight", "new", "delete"]);
    expect(menu.actions[0].systemIcon).toBe("square.and.pencil");
    expect(menu.actions[3].destructive).toBe(true);
    const noteId = quranNotesStore.getState().index.live[0]?.id;

    await act(async () => menu.onAction("delete"));
    expect(openQuranNotePeek).toHaveBeenCalledWith({ surah: 1, ayah: 2, noteId, via: "actions" });

    await act(async () => menu.onAction("open"));
    expect(openQuranNoteEditor).toHaveBeenLastCalledWith({
      mode: "note",
      surah: 1,
      ayah: 2,
      noteId,
    });
    await act(async () => menu.onAction("highlight"));
    expect(openQuranNoteEditor).toHaveBeenLastCalledWith({ mode: "highlight", surah: 1, ayah: 2 });
    await act(async () => menu.onAction("new"));
    expect(openQuranNoteEditor).toHaveBeenLastCalledWith({
      mode: "note",
      surah: 1,
      ayah: 2,
      fresh: true,
    });
  });

  it("renders nothing for an ayah without a note", async () => {
    await renderWithTheme(<AyahNoteMarker surah={1} ayah={2} ayahText={AYAH_TEXT} />);
    expect(screen.queryByTestId("ayah-note-marker")).toBeNull();
  });

  it("leaves the iOS menu icon unset for an action whose icon is a plain name", async () => {
    mockStringIcons = true;
    await save("Reflection");
    await renderWithTheme(<AyahNoteMarker surah={1} ayah={2} ayahText={AYAH_TEXT} />);
    const menu = lastProps(jest.mocked(ContextMenu));
    expect(menu.actions.map((a) => a.systemIcon)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("falls back to the generic open label when there is no hint label", async () => {
    mockLabelOverride = null;
    await save("Reflection");
    await renderWithTheme(<AyahNoteMarker surah={1} ayah={2} ayahText={AYAH_TEXT} />);
    expect(screen.getByLabelText("Open my note on 1:2")).toBeTruthy();
  });

  it("tints the glyph with the note's highlight colour", async () => {
    await save("Reflection", { color: "blue" });
    const { colors } = await theme();
    await renderWithTheme(<AyahNoteMarker surah={1} ayah={2} ayahText={AYAH_TEXT} />);
    expect(screen.getByTestId("ayah-note-marker")).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).toContain(annotationSwatch("blue", colors.card));
  });

  it("uses the generic 'has note' label on TV without a hint label", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      mockLabelOverride = null;
      await save("Reflection");
      await renderWithTheme(<AyahNoteMarker surah={1} ayah={2} ayahText={AYAH_TEXT} />);
      expect(screen.getByTestId("ayah-note-marker").props.accessibilityLabel).toBe("Has my note");
    } finally {
      restore();
    }
  });
});

describe("AyahNoteActions", () => {
  it("shows unselected Note + Highlight buttons for an ayah without notes", async () => {
    await renderWithTheme(<AyahNoteActions surah={1} ayah={2} />);
    const note = screen.getByLabelText("Write a note on ayah 1:2");
    expect(note.props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
    await fireEvent.press(screen.getByLabelText("Highlight ayah 1:2"));
    expect(openQuranNoteEditor).toHaveBeenCalledWith({ mode: "highlight", surah: 1, ayah: 2 });
  });

  it("marks Highlight selected for a coloured note and Note for tags", async () => {
    await save("", { color: "gold", tags: ["dua"] });
    await renderWithTheme(<AyahNoteActions surah={1} ayah={2} />);
    expect(screen.getByLabelText("Write a note on ayah 1:2").props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
    expect(screen.getByLabelText("Highlight ayah 1:2").props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
  });

  it("opens the note editor from the Note button", async () => {
    await renderWithTheme(<AyahNoteActions surah={1} ayah={2} />);
    await fireEvent.press(screen.getByLabelText("Write a note on ayah 1:2"));
    expect(openQuranNoteEditor).toHaveBeenCalledWith({ mode: "note", surah: 1, ayah: 2 });
  });

  it("is hidden on TV (read-only)", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderWithTheme(<AyahNoteActions surah={1} ayah={2} />);
      expect(screen.queryByLabelText("Write a note on ayah 1:2")).toBeNull();
      expect(screen.queryByLabelText("Highlight ayah 1:2")).toBeNull();
    } finally {
      restore();
    }
  });

  it("keeps Highlight in the More sheet for compact rows", async () => {
    await renderWithTheme(<AyahNoteActions surah={1} ayah={2} noteOnly />);
    expect(screen.getByLabelText("Write a note on ayah 1:2")).toBeTruthy();
    expect(screen.queryByLabelText("Highlight ayah 1:2")).toBeNull();
  });
});

describe("AnnotatedAyahText", () => {
  describe("recitation follow-along", () => {
    beforeEach(resetRecitation);

    const reciteWord = (position: number) =>
      setRecitation({ ayahKey: "1:2", reciting: true, position, duration: 4 });

    it("chips the recited word of the plain ayah, and nothing for other ayahs", async () => {
      const { tokens } = await theme();
      await renderWithTheme(
        <AnnotatedAyahText surah={1} ayah={2} text={AYAH_TEXT} fontSize={26} />,
      );
      expect(screen.queryByTestId("recited-word")).toBeNull();
      await reciteWord(0.1);
      const chip = screen.getByTestId("recited-word");
      expect(flattenStyle(chip.props.style).backgroundColor).toBe(tokens.recitation.word);
      await setRecitation({ ayahKey: "1:3", reciting: true, position: 0.1, duration: 4 });
      expect(screen.queryByTestId("recited-word")).toBeNull();
    });

    it("draws the recited word over the user's word highlight", async () => {
      await save("", spanExtra({ color: "blue" }));
      const { tokens } = await theme();
      await renderWithTheme(
        <AnnotatedAyahText surah={1} ayah={2} text={AYAH_TEXT} fontSize={26} />,
      );
      // Word 1 of 4 → a quarter into a 4 s track.
      await reciteWord(1.1);
      const chip = screen.getByTestId("recited-word");
      expect(flattenStyle(chip.props.style).backgroundColor).toBe(tokens.recitation.word);
    });

    it("follows along through tajweed colouring too", async () => {
      await renderWithTheme(
        <AnnotatedAyahText
          surah={1}
          ayah={2}
          text={AYAH_TEXT}
          tajweedSegments={TAJWEED}
          fontSize={26}
        />,
      );
      await reciteWord(0.1);
      expect(screen.getByTestId("recited-word")).toBeTruthy();
    });
  });

  it("bands the whole ayah behind its word spans when both are set", async () => {
    await save("", { color: "rose" });
    await save("", spanExtra({ color: "blue" }));
    await renderWithTheme(<AnnotatedAyahText surah={1} ayah={2} text={AYAH_TEXT} fontSize={26} />);
    const spans = flattenStyle(screen.getByTestId("annotated-ayah-spans").props.style);
    expect(spans.backgroundColor).toBe(annotationTint("rose", false));
  });

  it("underlines a highlighted, noted word run in the note's colour", async () => {
    await save("On these words", spanExtra({ color: "blue" }));
    const { colors } = await theme();
    await renderWithTheme(<AnnotatedAyahText surah={1} ayah={2} text={AYAH_TEXT} fontSize={26} />);
    const noteId = quranNotesStore.getState().index.live[0]?.id;
    const run = flattenStyle(screen.getByTestId(`noted-words-${noteId}`).props.style);
    expect(run.backgroundColor).toBe(annotationTint("blue", false));
    expect(run.textDecorationColor).toBe(annotationSwatch("blue", colors.card));
  });

  it("puts the note bar on the start edge in an RTL UI", async () => {
    mockRtl = true;
    await save("A whole-ayah reflection");
    await renderWithTheme(<AnnotatedAyahText surah={1} ayah={2} text={AYAH_TEXT} fontSize={26} />);
    const bar = flattenStyle(screen.getByTestId("annotated-ayah-note").props.style);
    expect(bar.borderStartWidth).toBeGreaterThan(0);
    expect(bar.borderEndWidth).toBeUndefined();
  });

  it("with tajweed on, shows a word span as an ayah tint and its note as the bar", async () => {
    await save("On these words", spanExtra({ color: "blue" }));
    await renderWithTheme(
      <AnnotatedAyahText
        surah={1}
        ayah={2}
        text={AYAH_TEXT}
        fontSize={26}
        tajweedSegments={TAJWEED}
      />,
    );
    expect(screen.queryByTestId("annotated-ayah-spans")).toBeNull();
    expect(
      flattenStyle(screen.getByTestId("annotated-ayah-tint").props.style).backgroundColor,
    ).toBe(annotationTint("blue", false));
    expect(screen.getByTestId("annotated-ayah-note")).toBeTruthy();
  });

  it("with tajweed on, a colour-only span tints without a note bar", async () => {
    await save("", spanExtra({ color: "gold" }));
    await renderWithTheme(
      <AnnotatedAyahText
        surah={1}
        ayah={2}
        text={AYAH_TEXT}
        fontSize={26}
        tajweedSegments={TAJWEED}
      />,
    );
    expect(screen.getByTestId("annotated-ayah-tint")).toBeTruthy();
    expect(screen.queryByTestId("annotated-ayah-note")).toBeNull();
  });
});

describe("usePageAyahHints", () => {
  const AYAHS = [1, 2, 3].map((ayah) => ({
    surah: 1,
    ayah,
    arabic: getSurahAyahs(1)[ayah - 1]?.arabic ?? "",
  }));

  async function hints(enabled = true) {
    const { result } = await renderHook(() => usePageAyahHints(AYAHS, enabled), {
      wrapper: ThemeWrapper,
    });
    return result.current;
  }

  it("is null when disabled or with no notes", async () => {
    expect(await hints()).toBeNull();
    await act(async () => {
      await quranNotesStore.getState().setAyahHighlight(1, 2, "gold");
    });
    expect(await hints(false)).toBeNull();
  });

  it("is null when the page's ayahs carry nothing to draw", async () => {
    // An empty note on 1:2 (no colour, no text) and a highlight off the page.
    await save("");
    await act(async () => {
      await quranNotesStore.getState().setAyahHighlight(1, 5, "gold");
    });
    expect(await hints()).toBeNull();
  });

  it("skips an empty note that arrived without text or colour (e.g. from sync)", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    await writeJSON(DB_KEYS.quranNotes, {
      empty: { id: "empty", surah: 1, ayah: 2, body: " ", tags: [], createdAt: at, updatedAt: at },
    });
    await act(async () => {
      await quranNotesStore.getState().load();
    });
    expect(quranNotesStore.getState().index.live).toHaveLength(1);
    expect(await hints()).toBeNull();
  });

  it("tints highlighted ayahs and underlines written notes", async () => {
    await act(async () => {
      await quranNotesStore.getState().setAyahHighlight(1, 1, "gold");
      await quranNotesStore.getState().save({ surah: 1, ayah: 3, body: "Note", tags: [] });
    });
    await save("Coloured note", { color: "blue" });
    const { colors } = await theme();
    const map = await hints();
    if (!map) throw new Error("expected hints");
    expect(map.get("1:1")).toEqual({
      tint: annotationTint("gold", false),
      noteId: null,
      underline: null,
    });
    expect(map.get("1:2")).toEqual({
      tint: annotationTint("blue", false),
      noteId: expect.any(String),
      underline: annotationSwatch("blue", colors.card),
    });
    expect(map.get("1:3")).toEqual({
      tint: null,
      noteId: expect.any(String),
      underline: colors.accentText,
    });
  });
});
