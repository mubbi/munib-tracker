import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, renderHook, screen } from "@testing-library/react-native";
import { Dimensions } from "react-native";

import {
  anchorFromEvent,
  noteHintHandlers,
  QuranNotePeekHost,
  runNoteAction,
  useNoteHintLabel,
  webHintProps,
} from "@/components/quran/note-hints";
import { placePopover } from "@/lib/quran-notes/note-preview";
import {
  closeQuranNoteEditor,
  closeQuranNotePeek,
  openQuranNotePeek,
  type QuranNotePeekTarget,
  quranNoteEditorStore,
  quranNotePeekStore,
  quranNotesStore,
} from "@/stores/quran-notes-store";
import { pressWebKey, resetWebKeyHandlerMock } from "@/test-support/mocks/web-key-handler";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme, ThemeWrapper } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/hooks/use-web-key-handler", () => ({
  ...require("@/test-support/mocks/web-key-handler").webKeyHandlerMock,
  useWebKeyHandler: () => {},
}));

let mockRtl = false;
jest.mock("@/lib/rtl", () => ({
  ...jest.requireActual("@/lib/rtl"),
  useIsRTL: () => mockRtl,
}));

async function saveNote(body: string, extra: Record<string, unknown> = {}) {
  let id = "";
  await act(async () => {
    const result = await quranNotesStore
      .getState()
      .save({ surah: 1, ayah: 2, body, tags: [], ...extra });
    if (result.ok) id = result.note.id;
  });
  return id;
}

async function openPeek(target: QuranNotePeekTarget) {
  await act(async () => openQuranNotePeek(target));
}

const editorTarget = () => quranNoteEditorStore.getState().target;
const peekTarget = () => quranNotePeekStore.getState().target;

beforeEach(async () => {
  mockRtl = false;
  resetWebKeyHandlerMock();
  await AsyncStorage.clear();
  await act(async () => {
    await quranNotesStore.getState().load();
  });
  closeQuranNoteEditor();
  closeQuranNotePeek();
});

describe("anchorFromEvent", () => {
  const box = { left: 1, top: 2, width: 3, height: 4 } as DOMRect;

  it("reads the current target's box", () => {
    expect(anchorFromEvent({ currentTarget: { getBoundingClientRect: () => box } })).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
  });

  it("falls back to the native event target", () => {
    expect(
      anchorFromEvent({
        currentTarget: {},
        nativeEvent: { target: { getBoundingClientRect: () => box } },
      }),
    ).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });

  it("is null without a measurable element", () => {
    expect(anchorFromEvent(null)).toBeNull();
    expect(anchorFromEvent({ nativeEvent: { target: {} } })).toBeNull();
  });
});

describe("noteHintHandlers (fine pointer)", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("opens the editor without a note id when the ref has none", () => {
    noteHintHandlers({ surah: 1, ayah: 2, noteId: null }, true).onPress();
    expect(editorTarget()).toMatchObject({ mode: "note", surah: 1, ayah: 2, noteId: undefined });
  });

  it("follows the pointer immediately within an ayah that is already showing", async () => {
    const handlers = noteHintHandlers({ surah: 1, ayah: 2, noteId: "a" }, true);
    handlers.onPointerEnter?.(null);
    expect(peekTarget()).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(250);
    });
    expect(peekTarget()).toMatchObject({ surah: 1, ayah: 2, noteId: "a", via: "hover" });

    noteHintHandlers({ surah: 1, ayah: 2, noteId: "b" }, true).onPointerEnter?.(null);
    expect(peekTarget()).toMatchObject({ noteId: "b", via: "hover" });

    // A different ayah waits for the hover delay again.
    noteHintHandlers({ surah: 1, ayah: 3, noteId: "c" }, true).onPointerEnter?.(null);
    expect(peekTarget()).toMatchObject({ ayah: 2 });
    await act(async () => {
      jest.advanceTimersByTime(250);
    });
    expect(peekTarget()).toMatchObject({ ayah: 3, noteId: "c" });
  });
});

describe("webHintProps keyboard", () => {
  it("opens on Enter / Space only", () => {
    const restore = setPlatform({ OS: "web" });
    try {
      const handlers = { onPress: jest.fn(), onPointerEnter: jest.fn() };
      const props = webHintProps(handlers, { keyboard: true }) as {
        focusable: boolean;
        onKeyDown: (event: { key?: string; preventDefault?: () => void }) => void;
      };
      expect(props.focusable).toBe(true);
      props.onKeyDown({ key: "a" });
      expect(handlers.onPress).not.toHaveBeenCalled();
      const preventDefault = jest.fn();
      props.onKeyDown({ key: " ", preventDefault });
      expect(preventDefault).toHaveBeenCalled();
      props.onKeyDown({ key: "Enter" });
      expect(handlers.onPress).toHaveBeenCalledTimes(2);
    } finally {
      restore();
    }
  });
});

describe("useNoteHintLabel", () => {
  it("names a tags-only note by its tags", async () => {
    await saveNote("", { tags: ["sabr", "shukr"] });
    const { result } = await renderHook(() => useNoteHintLabel(1, 2), { wrapper: ThemeWrapper });
    expect(result.current).toBe("My note on 1:2: #sabr #shukr");
  });
});

describe("runNoteAction", () => {
  const note = { id: "n1", surah: 2, ayah: 255 };

  it.each([
    ["open", { mode: "note", surah: 2, ayah: 255, noteId: "n1" }],
    ["highlight", { mode: "highlight", surah: 2, ayah: 255 }],
    ["new", { mode: "note", surah: 2, ayah: 255, fresh: true }],
  ] as const)("%s opens the editor", (id, expected) => {
    runNoteAction(id, note);
    expect(editorTarget()).toMatchObject(expected);
  });

  it("delete is left to the caller's confirmation", () => {
    runNoteAction("delete", note);
    expect(editorTarget()).toBeNull();
  });
});

describe("QuranNotePeekHost", () => {
  it("draws no hover card off web", async () => {
    await saveNote("Note");
    await renderWithTheme(<QuranNotePeekHost />);
    await openPeek({ surah: 1, ayah: 2, via: "hover" });
    expect(screen.queryByTestId("note-hover-card")).toBeNull();
  });

  describe("desktop hover card (web)", () => {
    let restore: () => void = () => {};
    beforeEach(() => {
      restore = setPlatform({ OS: "web" });
    });
    afterEach(() => restore());

    it("is empty for an ayah without written notes", async () => {
      await renderWithTheme(<QuranNotePeekHost />);
      await openPeek({ surah: 1, ayah: 2, via: "hover" });
      expect(screen.queryByTestId("note-hover-card")).toBeNull();
    });

    it("measures off-screen, then places itself and ignores other keys", async () => {
      await saveNote("First reflection");
      await renderWithTheme(<QuranNotePeekHost />);
      await openPeek({ surah: 1, ayah: 2, via: "focus" });
      const card = screen.getByTestId("note-hover-card");
      expect(flattenStyle(card.props.style).opacity).toBe(0);
      expect(flattenStyle(card.props.style).start).toBe(-10_000);

      await act(
        async () =>
          await fireEvent(card, "layout", { nativeEvent: { layout: { width: 300, height: 120 } } }),
      );
      const placed = flattenStyle(screen.getByTestId("note-hover-card").props.style);
      expect(placed.opacity).toBe(1);
      expect(placed.start).toEqual(expect.any(Number));
      expect(placed.start).not.toBe(-10_000);

      // Same size again keeps the placement.
      await act(
        async () =>
          await fireEvent(screen.getByTestId("note-hover-card"), "layout", {
            nativeEvent: { layout: { width: 300, height: 120 } },
          }),
      );
      expect(flattenStyle(screen.getByTestId("note-hover-card").props.style).start).toBe(
        placed.start,
      );

      expect(await pressWebKey("a")).toBeUndefined();
      expect(peekTarget()).not.toBeNull();
      expect(screen.getByText("Click to open · Esc to close")).toBeTruthy();
    });

    it("mirrors the placement from the right edge in RTL", async () => {
      await saveNote("First reflection");
      const anchor = { x: 40, y: 100, width: 20, height: 20 };
      const placedStart = async (rtl: boolean) => {
        mockRtl = rtl;
        await act(async () => closeQuranNotePeek());
        await renderWithTheme(<QuranNotePeekHost />);
        await openPeek({ surah: 1, ayah: 2, via: "hover", anchor });
        await act(
          async () =>
            await fireEvent(screen.getByTestId("note-hover-card"), "layout", {
              nativeEvent: { layout: { width: 300, height: 120 } },
            }),
        );
        return flattenStyle(screen.getByTestId("note-hover-card").props.style).start as number;
      };
      const viewport = Dimensions.get("window");
      const size = { width: 300, height: 120 };
      expect(await placedStart(false)).toBe(placePopover(anchor, size, viewport, false).left);
      // `placePopover` is physical; the card's logical start is measured from the right in RTL.
      expect(await placedStart(true)).toBe(
        viewport.width - placePopover(anchor, size, viewport, true).left - size.width,
      );
    });

    it("lists two notes, counts the rest and opens one on click", async () => {
      await saveNote("One");
      await saveNote("Two");
      await saveNote("Three");
      await renderWithTheme(<QuranNotePeekHost />);
      await openPeek({ surah: 1, ayah: 2, via: "hover" });
      expect(screen.getAllByLabelText("Open my note on 1:2")).toHaveLength(2);
      expect(screen.getByText("+1 more note")).toBeTruthy();
      await fireEvent.press(screen.getAllByLabelText("Open my note on 1:2")[0]);
      expect(editorTarget()).toMatchObject({ mode: "note", surah: 1, ayah: 2 });
    });
  });

  describe("phone peek sheet", () => {
    it("shows an empty state for an unknown surah with no notes", async () => {
      await renderWithTheme(<QuranNotePeekHost />);
      await openPeek({ surah: 200, ayah: 1, via: "press" });
      expect(screen.getByTestId("note-peek-sheet")).toBeTruthy();
      expect(screen.getByText("No notes on this ayah yet.")).toBeTruthy();
      expect(screen.queryByText("Open note")).toBeNull();
    });

    it("lists up to three notes, counts the rest and opens or long-presses one", async () => {
      for (const body of ["One", "Two", "Three", "Four"]) await saveNote(body);
      await renderWithTheme(<QuranNotePeekHost />);
      await openPeek({ surah: 1, ayah: 2, via: "press" });
      const rows = screen.getAllByLabelText("Open my note on 1:2");
      expect(rows).toHaveLength(3);
      expect(screen.getByText("+1 more note")).toBeTruthy();

      await fireEvent(rows[2], "longPress");
      expect(peekTarget()).toMatchObject({ via: "actions", anchor: null });

      await openPeek({ surah: 1, ayah: 2, via: "press" });
      await fireEvent.press(screen.getAllByLabelText("Open my note on 1:2")[1]);
      expect(editorTarget()).toMatchObject({ mode: "note", surah: 1, ayah: 2 });
    });
  });

  describe("actions sheet", () => {
    it("draws nothing without a written note", async () => {
      await renderWithTheme(<QuranNotePeekHost />);
      await openPeek({ surah: 1, ayah: 2, via: "actions" });
      expect(screen.queryByTestId("note-actions-sheet")).toBeNull();
    });

    it("cancelling the delete confirmation returns to the actions", async () => {
      await saveNote("Keep me");
      await renderWithTheme(<QuranNotePeekHost />);
      await openPeek({ surah: 1, ayah: 2, via: "actions" });
      await fireEvent.press(screen.getByTestId("note-action-delete"));
      expect(screen.queryByTestId("note-actions-sheet")).toBeNull();
      await fireEvent.press(screen.getByText("Cancel"));
      expect(screen.getByTestId("note-actions-sheet")).toBeTruthy();
      expect(quranNotesStore.getState().index.live).toHaveLength(1);
    });
  });
});
