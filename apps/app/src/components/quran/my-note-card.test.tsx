import type { AyahNote } from "@munib-tracker/shared/types";
import { screen } from "@testing-library/react-native";
import { MyNoteCard, NotePreviewCard } from "@/components/quran/my-note-card";
import { annotationSwatch } from "@/lib/quran-notes/annotation-colors";
import type { NotePreview } from "@/lib/quran-notes/note-preview";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

function buildNote(overrides: Partial<AyahNote> = {}): AyahNote {
  return {
    id: "n1",
    surah: 2,
    ayah: 255,
    body: "Ayat al-Kursi reflection",
    tags: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function buildPreview(overrides: Partial<NotePreview> = {}): NotePreview {
  return {
    id: "p1",
    surah: 2,
    ayah: 255,
    ref: "2:255",
    title: "Reflection",
    excerpt: "",
    tags: [],
    moreTags: 0,
    color: null,
    dir: "ltr",
    highlightOnly: false,
    ...overrides,
  };
}

const styleOf = (testID: string) => flattenStyle(screen.getByTestId(testID).props.style);

describe("MyNoteCard", () => {
  it("shows the label, ref, body and tags", async () => {
    await renderWithTheme(
      <MyNoteCard
        note={buildNote({ endAyah: 257, tags: ["tawhid", "night"] })}
        numberOfLines={3}
      />,
    );
    expect(screen.getByText("My note · 2:255–257")).toBeTruthy();
    const body = screen.getByText("Ayat al-Kursi reflection");
    expect(body.props.numberOfLines).toBe(3);
    expect(flattenStyle(body.props.style).writingDirection).toBe("ltr");
    expect(screen.getByText("#tawhid  #night")).toBeTruthy();
  });

  it("right-aligns an Arabic body", async () => {
    await renderWithTheme(<MyNoteCard note={buildNote({ body: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ" })} />);
    const body = screen.getByText("اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ");
    expect(flattenStyle(body.props.style)).toEqual(
      expect.objectContaining({ writingDirection: "rtl", textAlign: "right" }),
    );
  });

  it("labels a highlight-only note and colours the edge with its highlight", async () => {
    await renderWithTheme(<MyNoteCard note={buildNote({ body: "", color: "green" })} />);
    expect(screen.getByText("Highlight only")).toBeTruthy();
    const style = styleOf("my-note-n1");
    expect(style.borderStartColor).toBe(annotationSwatch("green", String(style.backgroundColor)));
  });

  it("uses a neutral edge without a highlight colour", async () => {
    await renderWithTheme(<MyNoteCard note={buildNote()} />);
    const style = styleOf("my-note-n1");
    expect(style.borderStartColor).toBeDefined();
    expect(style.borderStartColor).not.toBe(
      annotationSwatch("gold", String(style.backgroundColor)),
    );
    expect(screen.queryByText(/^#/)).toBeNull();
  });
});

describe("NotePreviewCard", () => {
  it("shows the ref, title, excerpt and tags with the overflow count", async () => {
    await renderWithTheme(
      <NotePreviewCard
        preview={buildPreview({ excerpt: "More text", tags: ["a", "b", "c"], moreTags: 2 })}
      />,
    );
    expect(screen.getByText("My note · 2:255")).toBeTruthy();
    expect(screen.getByText("Reflection")).toBeTruthy();
    expect(screen.getByText("More text")).toBeTruthy();
    expect(screen.getByText("#a  #b  #c  +2")).toBeTruthy();
  });

  it("hides the ref when asked and shows tags without an overflow count", async () => {
    await renderWithTheme(
      <NotePreviewCard preview={buildPreview({ tags: ["a"] })} showRef={false} />,
    );
    expect(screen.getByText("My note")).toBeTruthy();
    expect(screen.queryByText("My note · 2:255")).toBeNull();
    expect(screen.getByText("#a")).toBeTruthy();
  });

  it("labels a highlight-only preview and colours the edge against the given surface", async () => {
    await renderWithTheme(
      <NotePreviewCard
        preview={buildPreview({ title: "", color: "rose", highlightOnly: true })}
        surface="#ffffff"
      />,
    );
    expect(screen.getByText("Highlight only")).toBeTruthy();
    expect(screen.queryByText(/^#/)).toBeNull();
    const style = styleOf("note-preview-p1");
    expect(style.backgroundColor).toBe("#ffffff");
    expect(style.borderStartColor).toBe(annotationSwatch("rose", "#ffffff"));
  });

  it("sets right-to-left text for an Arabic preview", async () => {
    await renderWithTheme(
      <NotePreviewCard preview={buildPreview({ title: "تدبر", excerpt: "نص", dir: "rtl" })} />,
    );
    expect(flattenStyle(screen.getByText("تدبر").props.style).writingDirection).toBe("rtl");
    expect(flattenStyle(screen.getByText("نص").props.style).writingDirection).toBe("rtl");
  });
});
