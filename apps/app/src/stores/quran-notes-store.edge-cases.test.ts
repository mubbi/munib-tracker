import type { QuranNotesMap } from "@munib-tracker/shared/types";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { clearBlobHold, setBlobHold } from "@/sync/blob-hold";

import {
  closeQuranNoteEditor,
  closeQuranNotePeek,
  openQuranNoteEditor,
  openQuranNotePeek,
  quranNoteEditorStore,
  quranNotePeekStore,
  quranNotesStore,
  quranReaderViewportStore,
  setQuranReaderViewport,
  useAllNoteTags,
  useEnsureQuranNotesLoaded,
  useNotesForAyah,
  useQuranNote,
  useQuranNoteEditorTarget,
  useQuranNotePeek,
  useQuranNotesActions,
  useQuranNotesIndex,
  useQuranNotesNearlyFull,
  useQuranNotesReady,
  useQuranNotesSyncHold,
  useQuranReaderViewport,
} from "./quran-notes-store";

const T1 = "2026-11-20T00:00:00.000Z";
const realLoad = quranNotesStore.getState().load;

beforeEach(async () => {
  await AsyncStorage.clear();
  quranNotesStore.setState({ load: realLoad });
  await quranNotesStore.getState().load();
  quranNoteEditorStore.setState({ target: null });
  quranNotePeekStore.setState({ target: null });
  quranReaderViewportStore.setState({ viewport: null });
});

const stored = () => readJSON<QuranNotesMap>(DB_KEYS.quranNotes, {});
const live = () => quranNotesStore.getState().index.live;

async function saveOk(input: Parameters<ReturnType<typeof quranNotesStore.getState>["save"]>[0]) {
  const result = await quranNotesStore.getState().save(input);
  if (!result.ok) throw new Error(`save failed: ${result.error}`);
  return result.note;
}

describe("save", () => {
  it("stores an ayah range end only when it lies after the start", async () => {
    const range = await saveOk({ surah: 2, ayah: 1, endAyah: 5, body: "range", tags: [] });
    expect(range.endAyah).toBe(5);
    const backwards = await saveOk({ surah: 2, ayah: 7, endAyah: 3, body: "single", tags: [] });
    expect(backwards).not.toHaveProperty("endAyah");
  });

  it("keeps a word span with the ayah text hash, but never on a range", async () => {
    const words = { start: 1, end: 2 };
    const span = await saveOk({
      surah: 1,
      ayah: 2,
      body: "",
      tags: [],
      color: "blue",
      words,
      textHash: "h1",
    });
    expect(span).toMatchObject({ words, textHash: "h1" });
    const range = await saveOk({
      surah: 1,
      ayah: 2,
      endAyah: 4,
      body: "r",
      tags: [],
      words,
      textHash: "h1",
    });
    expect(range).not.toHaveProperty("words");
  });

  it("edits an existing note in place, keeping its id and creation time", async () => {
    const first = await saveOk({ surah: 3, ayah: 8, body: "first", tags: [] });
    const edited = await saveOk({ id: first.id, surah: 3, ayah: 8, body: "second", tags: ["x"] });
    expect(edited).toMatchObject({ id: first.id, createdAt: first.createdAt, body: "second" });
    expect(live()).toHaveLength(1);
  });

  it("reports a missing note when editing an unknown or deleted id", async () => {
    await expect(
      quranNotesStore.getState().save({ id: "ghost", surah: 1, ayah: 1, body: "x", tags: [] }),
    ).resolves.toEqual({ ok: false, error: "missing" });
    const note = await saveOk({ surah: 1, ayah: 1, body: "x", tags: [] });
    await quranNotesStore.getState().remove(note.id);
    await expect(
      quranNotesStore.getState().save({ id: note.id, surah: 1, ayah: 1, body: "y", tags: [] }),
    ).resolves.toEqual({ ok: false, error: "missing" });
  });
});

describe("remove", () => {
  it("is a no-op for an unknown or already deleted note", async () => {
    await quranNotesStore.getState().remove("ghost");
    expect(await stored()).toEqual({});
    const note = await saveOk({ surah: 1, ayah: 1, body: "x", tags: [] });
    await quranNotesStore.getState().remove(note.id);
    const tomb = (await stored())[note.id];
    await quranNotesStore.getState().remove(note.id);
    expect((await stored())[note.id]).toEqual(tomb);
  });
});

describe("setAyahHighlight", () => {
  it("clearing with no coloured whole-ayah note does nothing", async () => {
    await saveOk({ surah: 4, ayah: 1, body: "plain", tags: [] });
    await expect(quranNotesStore.getState().setAyahHighlight(4, 1, null)).resolves.toBeNull();
    expect(live()[0]?.body).toBe("plain");
  });

  it("skips notes that vanished from storage since the index was built", async () => {
    await quranNotesStore.getState().setAyahHighlight(5, 1, "gold");
    await writeJSON(DB_KEYS.quranNotes, {});
    await expect(quranNotesStore.getState().setAyahHighlight(5, 1, null)).resolves.toBeNull();
    expect(await stored()).toEqual({});
  });

  it("skips notes deleted in storage since the index was built", async () => {
    await quranNotesStore.getState().setAyahHighlight(5, 2, "gold");
    const [note] = live();
    const id = note?.id ?? "";
    const tomb = { ...(await stored())[id], deletedAt: T1 };
    await writeJSON(DB_KEYS.quranNotes, { [id]: tomb });
    await quranNotesStore.getState().setAyahHighlight(5, 2, null);
    expect((await stored())[id]).toEqual(tomb);
  });
});

describe("sync hold", () => {
  it("loads a parked hold and follows hold changes for the notes entity", async () => {
    await setBlobHold("quran_notes", { value: {}, updatedAt: T1, reason: "overflow", pending: 4 });
    await quranNotesStore.getState().load();
    expect(quranNotesStore.getState().syncHold).toEqual({ pending: 4 });

    await clearBlobHold("quran_notes");
    await waitFor(() => expect(quranNotesStore.getState().syncHold).toBeNull());

    await setBlobHold("quran_notes", { value: {}, updatedAt: T1, reason: "error" });
    await waitFor(() => expect(quranNotesStore.getState().syncHold).toEqual({ pending: 1 }));
  });

  it("ignores holds of other entities and holds before the store is ready", async () => {
    await setBlobHold("sunnah_habits", { value: {}, updatedAt: T1, reason: "error" });
    await act(async () => {
      await Promise.resolve();
    });
    expect(quranNotesStore.getState().syncHold).toBeNull();

    quranNotesStore.setState({ isReady: false });
    await setBlobHold("quran_notes", { value: {}, updatedAt: T1, reason: "error" });
    await act(async () => {
      await Promise.resolve();
    });
    expect(quranNotesStore.getState().syncHold).toBeNull();
  });
});

describe("hooks", () => {
  it("expose the index, ayah notes, single notes, tags, readiness and capacity", async () => {
    quranNotesStore.setState({ isReady: false });
    await writeJSON<QuranNotesMap>(DB_KEYS.quranNotes, {
      a: { id: "a", surah: 9, ayah: 1, body: "one", tags: ["sabr"], createdAt: T1, updatedAt: T1 },
      d: {
        id: "d",
        surah: 9,
        ayah: 2,
        body: "",
        tags: [],
        createdAt: T1,
        updatedAt: T1,
        deletedAt: T1,
      },
    });
    const { result } = await renderHook(() => {
      useEnsureQuranNotesLoaded();
      return {
        index: useQuranNotesIndex(),
        ayah: useNotesForAyah(9, 1),
        note: useQuranNote("a"),
        deleted: useQuranNote("d"),
        none: useQuranNote(null),
        tags: useAllNoteTags(),
        ready: useQuranNotesReady(),
        nearlyFull: useQuranNotesNearlyFull(),
        hold: useQuranNotesSyncHold(),
      };
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.index.live.map((n) => n.id)).toEqual(["a"]);
    expect(result.current.ayah?.map((n) => n.id)).toEqual(["a"]);
    expect(result.current.note?.body).toBe("one");
    expect(result.current.deleted).toBeUndefined();
    expect(result.current.none).toBeUndefined();
    expect(result.current.tags).toEqual(["sabr"]);
    expect(result.current.nearlyFull).toBe(false);
    expect(result.current.hold).toBeNull();
  });

  it("does not reload a ready store", async () => {
    const load = jest.fn(async () => undefined);
    quranNotesStore.setState({ isReady: true, load });
    await renderHook(() => useEnsureQuranNotesLoaded());
    expect(load).not.toHaveBeenCalled();
  });

  it("actions delegate to the store", async () => {
    const actions = useQuranNotesActions();
    const saved = await actions.save({ surah: 7, ayah: 1, body: "note", tags: [] });
    expect(saved.ok).toBe(true);
    await actions.setAyahHighlight(7, 2, "green");
    expect(
      live()
        .map((n) => n.ayah)
        .sort(),
    ).toEqual([1, 2]);
    if (saved.ok) await actions.remove(saved.note.id);
    expect(live().map((n) => n.ayah)).toEqual([2]);
    await writeJSON(DB_KEYS.quranNotes, {});
    await actions.load();
    expect(live()).toEqual([]);
  });
});

describe("note editor target", () => {
  it("opens (closing any peek) and closes", async () => {
    openQuranNotePeek({ surah: 1, ayah: 1, via: "press" });
    const { result } = await renderHook(() => useQuranNoteEditorTarget());
    await act(async () => openQuranNoteEditor({ mode: "note", surah: 1, ayah: 1 }));
    expect(result.current).toEqual({ mode: "note", surah: 1, ayah: 1 });
    expect(quranNotePeekStore.getState().target).toBeNull();
    await act(async () => closeQuranNoteEditor());
    expect(result.current).toBeNull();
  });
});

describe("note peek", () => {
  it("closes unconditionally, or only for a matching trigger", async () => {
    const { result } = await renderHook(() => useQuranNotePeek());
    await act(async () => closeQuranNotePeek());
    expect(result.current).toBeNull();

    await act(async () => openQuranNotePeek({ surah: 2, ayah: 3, via: "hover" }));
    expect(result.current).toMatchObject({ surah: 2, ayah: 3, via: "hover" });
    await act(async () => closeQuranNotePeek("press"));
    expect(result.current?.via).toBe("hover");
    await act(async () => closeQuranNotePeek(["focus", "hover"]));
    expect(result.current).toBeNull();

    await act(async () => openQuranNotePeek({ surah: 2, ayah: 3, via: "press" }));
    await act(async () => closeQuranNotePeek("press"));
    expect(result.current).toBeNull();

    await act(async () => openQuranNotePeek({ surah: 2, ayah: 3, via: "actions" }));
    await act(async () => closeQuranNotePeek());
    expect(result.current).toBeNull();
  });
});

describe("reader viewport", () => {
  it("publishes a changed viewport and ignores an equal one", async () => {
    const { result } = await renderHook(() => useQuranReaderViewport());
    const first = { surah: 2, from: 1, to: 10 };
    await act(async () => setQuranReaderViewport(first));
    expect(result.current).toBe(first);

    await act(async () => setQuranReaderViewport({ ...first }));
    expect(result.current).toBe(first);
    await act(async () => setQuranReaderViewport(first));
    expect(result.current).toBe(first);

    for (const next of [
      { surah: 3, from: 1, to: 10 },
      { surah: 3, from: 2, to: 10 },
      { surah: 3, from: 2, to: 11 },
    ]) {
      await act(async () => setQuranReaderViewport(next));
      expect(result.current).toBe(next);
    }

    await act(async () => setQuranReaderViewport(null));
    expect(result.current).toBeNull();
    await act(async () => setQuranReaderViewport(null));
    expect(result.current).toBeNull();
    await act(async () => setQuranReaderViewport(first));
    expect(result.current).toBe(first);
  });
});
