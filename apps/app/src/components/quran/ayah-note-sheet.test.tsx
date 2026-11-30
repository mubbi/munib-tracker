import type { AyahNote } from "@munib-tracker/shared/types";
import { hashAyahText } from "@munib-tracker/shared/utils";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { AyahNoteSheet } from "@/components/quran/ayah-note-sheet";
import type { UseSpeechToTextOptions } from "@/hooks/use-speech-to-text";
import i18n from "@/i18n";
import { useIsRTL } from "@/lib/rtl";
import { deferred } from "@/test-support/async";
import { ancestorProps } from "@/test-support/fiber";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/rtl", () => ({
  ...jest.requireActual("@/lib/rtl"),
  useIsRTL: jest.fn(() => false),
}));
jest.mock("@/lib/quran", () => ({
  getSurahAyahs: jest.fn(() => mockAyahs),
}));
jest.mock("@/hooks/use-speech-to-text", () => ({
  useSpeechToText: (options: UseSpeechToTextOptions) => {
    mockSttOptions = options;
    return mockStt;
  },
}));
jest.mock("@/stores/quran-notes-store", () => ({
  useQuranNotesActions: () => ({ save: mockSave, remove: mockRemove }),
  useAllNoteTags: () => mockNotes.allTags,
  useQuranNotesNearlyFull: () => mockNotes.nearlyFull,
  useQuranNotesSyncHold: () => mockNotes.syncHold,
  useNotesForAyah: () => mockNotes.ayahNotes,
  useQuranNote: (id: string | undefined) => (id ? mockNotes.byId[id] : undefined),
}));

const IKHLAS_1 = "قُلْ هُوَ ٱللَّهُ أَحَدٌ";

let mockAyahs: { arabic: string }[] = [];
let mockSttOptions: UseSpeechToTextOptions | null = null;
const mockStt = {
  available: true,
  listening: false,
  level: { value: 0 },
  start: jest.fn(async () => undefined),
  stop: jest.fn(),
  abort: jest.fn(),
};
const mockSave = jest.fn();
const mockRemove = jest.fn(async () => undefined);
let mockNotes: {
  allTags: string[];
  nearlyFull: boolean;
  syncHold: { pending: number } | null;
  ayahNotes: AyahNote[] | undefined;
  byId: Record<string, AyahNote>;
};

const t = (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars);

function note(overrides: Partial<AyahNote> = {}): AyahNote {
  return {
    id: "n1",
    surah: 112,
    ayah: 1,
    body: "My reflection",
    tags: ["tawhid"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

type Props = Parameters<typeof AyahNoteSheet>[0];

async function renderSheet(props: Partial<Props> = {}) {
  const onClose = jest.fn();
  const all: Props = { visible: true, surah: 112, ayah: 1, onClose, ...props };
  const view = await renderWithTheme(<AyahNoteSheet {...all} />);
  return {
    onClose,
    rerender: (next: Partial<Props>) =>
      view.rerender(<AyahNoteSheet {...all} {...next} onClose={onClose} />),
  };
}

const body = () => screen.getByTestId("ayah-note-body");
const tagInput = () => screen.getByTestId("ayah-note-tag-input");
const press = (label: string) => fireEvent.press(screen.getByLabelText(label));
const pressText = (text: string) => fireEvent.press(screen.getByText(text));
const savedInput = () => mockSave.mock.calls.at(-1)?.[0];

beforeEach(() => {
  jest.clearAllMocks();
  resetToastMock();
  jest.mocked(useIsRTL).mockReturnValue(false);
  mockAyahs = [{ arabic: IKHLAS_1 }, { arabic: "ٱللَّهُ ٱلصَّمَدُ" }];
  mockSttOptions = null;
  mockStt.available = true;
  mockStt.listening = false;
  mockSave.mockResolvedValue({ ok: true, note: note() });
  mockNotes = { allTags: [], nearlyFull: false, syncHold: null, ayahNotes: undefined, byId: {} };
});

describe("AyahNoteSheet — opening", () => {
  it("starts an empty note on a fresh ayah with the surah name and reference", async () => {
    await renderSheet();
    expect(screen.getByText("Al-Ikhlas · 112:1")).toBeTruthy();
    expect(screen.getByText(t("quranNotes.notTafsir"))).toBeTruthy();
    expect(body().props.value).toBe("");
    // A new note has nothing to delete.
    expect(screen.queryByText(t("quranNotes.delete"))).toBeNull();
  });

  it("edits the explicit note by id", async () => {
    mockNotes.byId.n7 = note({ id: "n7", body: "Picked", ayah: 2, endAyah: 3 });
    await renderSheet({ noteId: "n7" });
    expect(body().props.value).toBe("Picked");
    expect(screen.getByText("Al-Ikhlas · 112:2–3")).toBeTruthy();
    expect(screen.getByText(t("quranNotes.delete"))).toBeTruthy();
  });

  it("opens the newest note that starts on this ayah (not one that only covers it)", async () => {
    mockNotes.ayahNotes = [
      note({ id: "range", ayah: 1, endAyah: 2, body: "Starts earlier" }),
      note({ id: "here", ayah: 2, body: "Starts here", color: "green" }),
    ];
    await renderSheet({ ayah: 2 });
    expect(body().props.value).toBe("Starts here");
    expect(screen.getByLabelText(t("quranNotes.color.green")).props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
  });

  it("starts a blank note when `fresh` even though the ayah has one", async () => {
    mockNotes.ayahNotes = [note({ body: "Existing" })];
    await renderSheet({ fresh: true });
    expect(body().props.value).toBe("");
  });

  it("starts blank when no note on the ayah starts there", async () => {
    mockNotes.ayahNotes = [note({ ayah: 1, endAyah: 3 })];
    await renderSheet({ ayah: 2 });
    expect(body().props.value).toBe("");
  });

  it("resets the draft each time it reopens", async () => {
    const { rerender } = await renderSheet();
    await fireEvent.changeText(body(), "Unsaved");
    await rerender({ visible: false });
    expect(mockStt.abort).toHaveBeenCalled();
    expect(screen.queryByTestId("ayah-note-body")).toBeNull();
    await rerender({ visible: true });
    expect(body().props.value).toBe("");
  });

  it("drops the surah name, range end and word picker for an unknown surah", async () => {
    mockAyahs = [];
    await renderSheet({ surah: 200, ayah: 1 });
    expect(screen.getByText(" · 200:1")).toBeTruthy();
    expect(screen.queryByText(t("quranNotes.rangeEnd"))).toBeNull();
    expect(screen.queryByLabelText(t("quranNotes.wordsToggle"))).toBeNull();
  });

  it("shows the nearly-full and sync-hold warnings", async () => {
    mockNotes.nearlyFull = true;
    mockNotes.syncHold = { pending: 3 };
    await renderSheet();
    expect(screen.getByText(t("quranNotes.nearlyFull"))).toBeTruthy();
    expect(screen.getByText(t("quranNotes.syncFull", { count: 3 }))).toBeTruthy();
  });
});

describe("AyahNoteSheet — writing direction", () => {
  const direction = () => flattenStyle(body().props.style);

  it("writes an English note left to right", async () => {
    await renderSheet();
    await fireEvent.changeText(body(), "Patience");
    expect(direction()).toMatchObject({ writingDirection: "ltr", textAlign: "left" });
  });

  it("writes an Urdu / Arabic note right to left in any UI", async () => {
    await renderSheet();
    await fireEvent.changeText(body(), "صبر");
    expect(direction()).toMatchObject({ writingDirection: "rtl", textAlign: "right" });
  });

  it("falls back to the UI direction for a note with no letters yet", async () => {
    const dir = jest.spyOn(i18n, "dir").mockReturnValue("rtl");
    try {
      await renderSheet();
      expect(direction()).toMatchObject({ writingDirection: "rtl" });
    } finally {
      dir.mockRestore();
    }
  });

  it("falls back to left to right without a direction helper", async () => {
    const host = i18n as unknown as { dir?: unknown };
    const own = Object.hasOwn(host, "dir");
    const original = host.dir;
    host.dir = undefined;
    try {
      await renderSheet();
      expect(direction()).toMatchObject({ writingDirection: "ltr" });
    } finally {
      if (own) host.dir = original;
      else delete host.dir;
    }
  });

  it("dictates in English when i18n has no language yet", async () => {
    const restore = jest.replaceProperty(i18n, "language", undefined as never);
    try {
      await renderSheet();
      expect(mockSttOptions?.uiLocale).toBe("en");
    } finally {
      restore.restore();
    }
  });
});

describe("AyahNoteSheet — dictation", () => {
  it("dictates into the note body", async () => {
    await renderSheet();
    await fireEvent.changeText(body(), "Draft");
    await press(t("journal.stt.dictate"));
    expect(mockStt.start).toHaveBeenCalledWith("note", "Draft", "other");
    await act(async () => mockSttOptions?.onTranscript("x".repeat(6000)));
    expect(body().props.value).toHaveLength(5000);
  });

  it("stops dictation from the mic and aborts it when the user types", async () => {
    mockStt.listening = true;
    await renderSheet();
    const mic = screen.getByLabelText(t("journal.stt.stopDictate"));
    expect(mic.props.accessibilityHint).toBe(t("journal.stt.listening"));
    await fireEvent.press(mic);
    expect(mockStt.stop).toHaveBeenCalled();
    mockStt.abort.mockClear();
    await fireEvent.changeText(body(), "typed");
    expect(mockStt.abort).toHaveBeenCalledTimes(1);
  });

  it("does not abort when typing without dictation", async () => {
    await renderSheet();
    mockStt.abort.mockClear();
    await fireEvent.changeText(body(), "typed");
    expect(mockStt.abort).not.toHaveBeenCalled();
  });

  it("hides the mic where dictation is unavailable", async () => {
    mockStt.available = false;
    await renderSheet();
    expect(screen.queryByLabelText(t("journal.stt.dictate"))).toBeNull();
  });

  it("hides the mic on TV", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderSheet();
      expect(screen.queryByLabelText(t("journal.stt.dictate"))).toBeNull();
    } finally {
      restore();
    }
  });

  it.each([
    ["permission", "warning", "journal.stt.permissionDenied"],
    ["unavailable", "warning", "journal.stt.unavailable"],
    ["noSpeech", "info", "journal.stt.couldNotHear"],
    ["failed", "error", "journal.stt.errorGeneric"],
  ] as const)("a %s error shows a %s toast", async (kind, level, key) => {
    await renderSheet();
    await act(async () => mockSttOptions?.onError?.(kind as never));
    expect(mockToast[level]).toHaveBeenCalledWith(t(key));
  });
});

describe("AyahNoteSheet — tags", () => {
  const chips = () =>
    screen.queryAllByLabelText(/^Remove tag /).map((n) => n.props.accessibilityLabel);

  it("adds a tag on comma, on return and from a suggestion, and removes one", async () => {
    mockNotes.allTags = ["patience", "prayer"];
    await renderSheet();
    await fireEvent.changeText(tagInput(), "Gratitude,");
    expect(chips()).toEqual([t("quranNotes.removeTag", { tag: "gratitude" })]);
    expect(tagInput().props.value).toBe("");

    await fireEvent.changeText(tagInput(), "#Hope");
    expect(tagInput().props.value).toBe("#Hope");
    await fireEvent(tagInput(), "submitEditing");
    expect(chips()).toHaveLength(2);

    await press(t("quranNotes.addTag", { tag: "patience" }));
    expect(chips()).toHaveLength(3);
    // Used tags are no longer suggested.
    expect(screen.queryByLabelText(t("quranNotes.addTag", { tag: "patience" }))).toBeNull();

    await press(t("quranNotes.removeTag", { tag: "hope" }));
    expect(chips()).toEqual([
      t("quranNotes.removeTag", { tag: "gratitude" }),
      t("quranNotes.removeTag", { tag: "patience" }),
    ]);
  });

  it("ignores an empty or duplicate tag", async () => {
    mockNotes.byId.n1 = note({ tags: ["hope"] });
    await renderSheet({ noteId: "n1" });
    await fireEvent.changeText(tagInput(), " ,");
    await fireEvent.changeText(tagInput(), "HOPE\n");
    expect(chips()).toEqual([t("quranNotes.removeTag", { tag: "hope" })]);
    expect(tagInput().props.value).toBe("");
  });

  it("swaps the input for a label once the tag limit is reached", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `tag${i}`);
    mockNotes.byId.n1 = note({ tags: ten });
    mockNotes.allTags = ["spare"];
    await renderSheet({ noteId: "n1" });
    expect(screen.queryByTestId("ayah-note-tag-input")).toBeNull();
    expect(screen.getByText(t("quranNotes.tags"))).toBeTruthy();
    // A suggestion cannot push past the limit either.
    await press(t("quranNotes.addTag", { tag: "spare" }));
    expect(chips()).toHaveLength(10);
  });

  it("shows no suggestion row without known tags", async () => {
    await renderSheet();
    expect(screen.queryByLabelText(/^Add tag /)).toBeNull();
  });
});

describe("AyahNoteSheet — range and words", () => {
  const increase = () => press(t("common.increase", { label: t("quranNotes.rangeEnd") }));
  const decrease = () => press(t("common.decrease", { label: t("quranNotes.rangeEnd") }));
  const word = (index: number) => screen.getByTestId(`ayah-note-word-${index}`);
  const isOn = (index: number) => word(index).props.accessibilityState?.selected === true;
  const openWords = () => press(t("quranNotes.wordsToggle"));

  it("extends the note over a range (hiding the word picker) and back", async () => {
    await renderSheet();
    await increase();
    expect(screen.getByText("Al-Ikhlas · 112:1–2")).toBeTruthy();
    expect(screen.queryByLabelText(t("quranNotes.wordsToggle"))).toBeNull();
    await decrease();
    expect(screen.getByText("Al-Ikhlas · 112:1")).toBeTruthy();
    expect(screen.getByLabelText(t("quranNotes.wordsToggle"))).toBeTruthy();
  });

  it("never runs the range past the surah's last ayah", async () => {
    mockAyahs = [{ arabic: IKHLAS_1 }, { arabic: "a" }, { arabic: "b" }, { arabic: "c" }];
    await renderSheet({ ayah: 3 });
    await increase();
    await increase();
    expect(screen.getByText("Al-Ikhlas · 112:3–4")).toBeTruthy();
  });

  it("hides the range end on a surah's last ayah", async () => {
    await renderSheet({ ayah: 4 });
    expect(screen.queryByText(t("quranNotes.rangeEnd"))).toBeNull();
  });

  it("hides the word picker for a one-word ayah", async () => {
    mockAyahs = [{ arabic: "الم" }];
    await renderSheet();
    expect(screen.queryByLabelText(t("quranNotes.wordsToggle"))).toBeNull();
  });

  it("picks a word span by first and last word, shrinks and clears it", async () => {
    await renderSheet();
    await openWords();
    expect(screen.getByText(t("quranNotes.wordsHint"))).toBeTruthy();
    expect(screen.getByLabelText(t("quranNotes.wordsToggle")).props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: true }),
    );

    await fireEvent.press(word(1));
    expect([0, 1, 2, 3].map(isOn)).toEqual([false, true, false, false]);
    await fireEvent.press(word(3));
    expect([0, 1, 2, 3].map(isOn)).toEqual([false, true, true, true]);
    await fireEvent.press(word(0));
    expect([0, 1, 2, 3].map(isOn)).toEqual([true, true, true, true]);
    expect(screen.getByText(t("quranNotes.wordsSelected", { count: 4 }))).toBeTruthy();
    // Tapping inside shrinks to that word; tapping it again clears the span.
    await fireEvent.press(word(2));
    expect([0, 1, 2, 3].map(isOn)).toEqual([false, false, true, false]);
    await fireEvent.press(word(2));
    expect([0, 1, 2, 3].map(isOn)).toEqual([false, false, false, false]);
    expect(screen.getByText(t("quranNotes.wordsToggle"))).toBeTruthy();

    await openWords();
    expect(screen.queryByTestId("ayah-note-word-0")).toBeNull();
  });

  it("tints picked words with the note colour (gold by default)", async () => {
    await renderSheet();
    await openWords();
    await fireEvent.press(word(0));
    const gold = flattenStyle(word(0).props.style).backgroundColor;
    await press(t("quranNotes.color.blue"));
    const blue = flattenStyle(word(0).props.style).backgroundColor;
    expect(gold).toEqual(expect.any(String));
    expect(blue).not.toBe(gold);
    expect(flattenStyle(word(1).props.style).backgroundColor).not.toBe(blue);
  });

  it.each([
    [false, "row-reverse"],
    [true, "row"],
  ])("lays the words out right to left (RTL UI: %s)", async (rtl, flexDirection) => {
    jest.mocked(useIsRTL).mockReturnValue(rtl);
    await renderSheet();
    await openWords();
    // The nearest wrapping row around the word chips.
    let row = screen.getByTestId("ayah-note-word-0").parent;
    while (row && flattenStyle(row.props.style).flexWrap !== "wrap") row = row.parent;
    expect(flattenStyle(row?.props.style).flexDirection).toBe(flexDirection);
  });

  it("drops the word span when the range is extended", async () => {
    mockNotes.byId.n1 = note({ words: { start: 0, end: 1 } });
    await renderSheet({ noteId: "n1" });
    expect(screen.getByText(t("quranNotes.wordsSelected", { count: 2 }))).toBeTruthy();
    await increase();
    await decrease();
    expect(screen.getByText(t("quranNotes.wordsToggle"))).toBeTruthy();
  });
});

describe("AyahNoteSheet — saving", () => {
  const save = () => pressText(t("quranNotes.save"));

  it("saves a whole-ayah note with its pending tag, colour and word span", async () => {
    const { onClose } = await renderSheet();
    await fireEvent.changeText(body(), "Reflection");
    await fireEvent.changeText(tagInput(), "Mercy");
    await press(t("quranNotes.color.rose"));
    await press(t("quranNotes.wordsToggle"));
    await fireEvent.press(screen.getByTestId("ayah-note-word-1"));
    await save();
    expect(mockStt.abort).toHaveBeenCalled();
    expect(savedInput()).toEqual({
      id: undefined,
      surah: 112,
      ayah: 1,
      endAyah: undefined,
      body: "Reflection",
      tags: ["mercy"],
      color: "rose",
      words: { start: 1, end: 1 },
      textHash: hashAyahText(IKHLAS_1),
    });
    expect(mockToast.success).toHaveBeenCalledWith(t("quranNotes.saved"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("saves a range without a word span and keeps an already-added pending tag once", async () => {
    mockNotes.byId.n1 = note({ tags: ["hope"], color: "gold" });
    await renderSheet({ noteId: "n1" });
    await press(t("common.increase", { label: t("quranNotes.rangeEnd") }));
    await fireEvent.changeText(tagInput(), "hope");
    await save();
    expect(savedInput()).toMatchObject({
      id: "n1",
      endAyah: 2,
      tags: ["hope"],
      color: "gold",
      words: null,
      textHash: null,
    });
  });

  it("saves no text hash without a word span", async () => {
    await renderSheet();
    await fireEvent.changeText(body(), "Plain");
    await save();
    expect(savedInput()).toMatchObject({ words: null, textHash: null, tags: [] });
  });

  it.each([
    ["full", "error", "quranNotes.full"],
    ["empty", "info", "quranNotes.emptyDraft"],
  ] as const)("keeps the sheet open on a %s result", async (error, level, key) => {
    mockSave.mockResolvedValue({ ok: false, error });
    const { onClose } = await renderSheet();
    await save();
    expect(mockToast[level]).toHaveBeenCalledWith(t(key));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes quietly when the note vanished meanwhile", async () => {
    mockSave.mockResolvedValue({ ok: false, error: "missing" });
    const { onClose } = await renderSheet();
    await save();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("ignores a second save while the first is in flight", async () => {
    const pending = deferred<{ ok: true; note: AyahNote }>();
    mockSave.mockReturnValue(pending.promise);
    const { onClose } = await renderSheet();
    await fireEvent.changeText(body(), "Once");
    await save();
    const button = screen.getByRole("button", { name: t("quranNotes.save") });
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    await save();
    await act(async () => {
      pending.resolve({ ok: true, note: note() });
      await pending.promise;
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores a save that reaches the handler while one is already in flight", async () => {
    const pending = deferred<{ ok: true; note: AyahNote }>();
    mockSave.mockReturnValue(pending.promise);
    const { onClose } = await renderSheet();
    await fireEvent.changeText(body(), "Once");
    await save();
    // The disabled button blocks taps; call its handler directly to hit the in-flight guard.
    const button = screen.getByRole("button", { name: t("quranNotes.save") });
    const { onPress } = ancestorProps<{ onPress: () => void }>(
      button,
      (props) => props.label === t("quranNotes.save") && typeof props.onPress === "function",
    );
    await act(async () => onPress());
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockStt.abort).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ ok: true, note: note() });
      await pending.promise;
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("cancels without saving", async () => {
    const { onClose } = await renderSheet();
    await pressText(t("common.cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockSave).not.toHaveBeenCalled();
  });
});

describe("AyahNoteSheet — deleting", () => {
  beforeEach(() => {
    mockNotes.byId.n1 = note();
  });

  it("asks first, then deletes the note and closes", async () => {
    const { onClose } = await renderSheet({ noteId: "n1" });
    await pressText(t("quranNotes.delete"));
    expect(screen.getByText(t("quranNotes.deleteTitle"))).toBeTruthy();
    expect(screen.getByText(t("quranNotes.deleteBody", { ref: "112:1" }))).toBeTruthy();
    expect(screen.queryByTestId("ayah-note-body")).toBeNull();
    await pressText(t("quranNotes.delete"));
    expect(mockRemove).toHaveBeenCalledWith("n1");
    expect(mockToast.success).toHaveBeenCalledWith(t("quranNotes.deleted"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("still closes (without a remove) when the note vanished while confirming", async () => {
    const { onClose, rerender } = await renderSheet({ noteId: "n1" });
    await pressText(t("quranNotes.delete"));
    delete mockNotes.byId.n1;
    await rerender({});
    await pressText(t("quranNotes.delete"));
    expect(mockRemove).not.toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith(t("quranNotes.deleted"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("returns to the editor when the delete is cancelled", async () => {
    await renderSheet({ noteId: "n1" });
    await pressText(t("quranNotes.delete"));
    await pressText(t("common.cancel"));
    expect(screen.queryByText(t("quranNotes.deleteTitle"))).toBeNull();
    expect(body().props.value).toBe("My reflection");
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("returns to the editor when the delete dialog is dismissed", async () => {
    await renderSheet({ noteId: "n1" });
    await pressText(t("quranNotes.delete"));
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByText(t("quranNotes.deleteTitle"))).toBeNull();
    expect(body()).toBeTruthy();
    expect(mockRemove).not.toHaveBeenCalled();
  });
});
