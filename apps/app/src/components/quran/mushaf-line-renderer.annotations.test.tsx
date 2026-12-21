import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import {
  type MushafAnnotationRender,
  type MushafLineNote,
  useMushafAnnotations,
} from "@/components/quran/mushaf-annotations";
import { MushafLineRenderer } from "@/components/quran/mushaf-line-renderer";
import { useQcfPageFont } from "@/hooks/use-qcf-page-font";
import {
  buildAyah,
  buildMushafPageLayout,
  buildMushafTextLine,
} from "@/test-support/fixtures/quran";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/hooks/use-qcf-page-font", () => ({ useQcfPageFont: jest.fn() }));
jest.mock("@/components/quran/mushaf-annotations", () => ({
  ...jest.requireActual("@/components/quran/mushaf-annotations"),
  useMushafAnnotations: jest.fn(() => null),
}));
let mockFineHover = false;
jest.mock("@/hooks/use-fine-pointer-hover", () => ({
  useFinePointerHover: () => mockFineHover,
}));
jest.mock("@/components/quran/note-hints", () => {
  const actual = jest.requireActual("@/components/quran/note-hints");
  const { Text: RNText } = require("react-native");
  return {
    ...actual,
    TvNoteFocusPreview: ({ surah, ayah }: { surah: number; ayah: number }) => (
      <RNText>{`tv note ${surah}:${ayah}`}</RNText>
    ),
  };
});

const fontState = jest.mocked(useQcfPageFont);
const annotationsMock = jest.mocked(useMushafAnnotations);

const LINE_A = buildMushafTextLine({ glyphs: "ﱁ", verseRange: "1:1-1:2" });
const LINE_B = buildMushafTextLine({ glyphs: "ﱂ", verseRange: "1:2-1:3" });
const NOTE: MushafLineNote = { surah: 1, ayah: 1, noteId: "n1", underline: "#123456" };

type RendererProps = Partial<Parameters<typeof MushafLineRenderer>[0]>;

function setFont(state: { ready: boolean; failed?: boolean; retry?: () => void }) {
  fontState.mockReturnValue({
    fontFamily: "QCF_P001",
    basmalaFontFamily: "QCF_BSML",
    ...state,
  } as ReturnType<typeof useQcfPageFont>);
}

function buildAnnotations(overrides: Partial<MushafAnnotationRender> = {}): MushafAnnotationRender {
  return {
    renderLineGlyphs: () => null,
    lineTint: () => null,
    lineNote: () => null,
    lineLevelNotes: false,
    ...overrides,
  };
}

async function renderLines(props: RendererProps = {}, lines = [LINE_A, LINE_B]) {
  await renderWithTheme(
    <MushafLineRenderer layout={buildMushafPageLayout({ lines })} page={1} {...props} />,
  );
}

describe("MushafLineRenderer annotations and font states", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    jest.clearAllMocks();
    mockFineHover = false;
    annotationsMock.mockReturnValue(null);
    setFont({ ready: true });
  });

  it("reads an ayah spanning two lines once and skips ayahs without text", async () => {
    await renderLines({
      ayahs: [
        buildAyah({ surah: 1, ayah: 1, arabic: "ar-1" }),
        buildAyah({ surah: 1, ayah: 2, arabic: "ar-2" }),
      ],
    });
    expect(screen.getByLabelText("1:1, ar-1, ar-2")).toBeTruthy();
    // 1:2 was read on the first line; 1:3 has no Unicode text supplied.
    expect(screen.getByLabelText("1:2")).toBeTruthy();
  });

  it("enables annotations only when asked and when the caller doesn't own the glyphs", async () => {
    await renderLines({ showAnnotations: true });
    expect(annotationsMock).toHaveBeenLastCalledWith(1, expect.any(Object), true, undefined);

    await renderLines({ showAnnotations: true, renderLineGlyphs: () => null });
    expect(annotationsMock).toHaveBeenLastCalledWith(1, expect.any(Object), false, undefined);

    await renderLines();
    expect(annotationsMock).toHaveBeenLastCalledWith(1, expect.any(Object), false, undefined);
  });

  it("maps notes through another print's word map when given one", async () => {
    const wordMap = { lines: {}, wordExact: true };
    await renderLines({ showAnnotations: true, wordMap });
    expect(annotationsMock).toHaveBeenLastCalledWith(1, expect.any(Object), true, wordMap);
  });

  it("tints annotated lines, draws their word runs, and labels noted lines", async () => {
    annotationsMock.mockReturnValue(
      buildAnnotations({
        lineTint: (index) => (index === 1 ? "#abcdef" : null),
        lineNote: (index) => (index === 0 ? NOTE : null),
        renderLineGlyphs: (index) => (index === 0 ? <Text>runs 0</Text> : null),
      }),
    );
    await renderLines({ showAnnotations: true });
    expect(screen.getByText("runs 0")).toBeTruthy();
    expect(screen.getByLabelText("1:1, Has my note")).toBeTruthy();
    expect(flattenStyle(screen.getByLabelText("1:2").props.style).backgroundColor).toBe("#abcdef");
    // Word-mapped pages draw no line underline.
    expect(flattenStyle(screen.getByText("ﱂ").props.style).textDecorationLine).toBeUndefined();
  });

  it("keeps the playback highlight over an annotation tint", async () => {
    annotationsMock.mockReturnValue(buildAnnotations({ lineTint: () => "#abcdef" }));
    await renderLines({ showAnnotations: true, highlightAyah: { surah: 1, ayah: 3 } });
    expect(flattenStyle(screen.getByLabelText("1:2").props.style).backgroundColor).not.toBe(
      "#abcdef",
    );
    expect(flattenStyle(screen.getByLabelText("1:1").props.style).backgroundColor).toBe("#abcdef");
  });

  it("underlines noted lines on fallback pages and wires the hover card for a fine pointer", async () => {
    onPlatform({ OS: "web" });
    mockFineHover = true;
    annotationsMock.mockReturnValue(
      buildAnnotations({ lineLevelNotes: true, lineNote: (index) => (index === 0 ? NOTE : null) }),
    );
    await renderLines({ showAnnotations: true });
    expect(flattenStyle(screen.getByText("ﱁ").props.style)).toEqual(
      expect.objectContaining({ textDecorationLine: "underline", textDecorationColor: "#123456" }),
    );
    expect(typeof screen.getByLabelText("1:1, Has my note").props.onPointerEnter).toBe("function");
    expect(screen.getByLabelText("1:2").props.onPointerEnter).toBeUndefined();
  });

  it("underlines fallback notes without hover handlers on touch screens", async () => {
    annotationsMock.mockReturnValue(
      buildAnnotations({ lineLevelNotes: true, lineNote: () => NOTE }),
    );
    await renderLines({ showAnnotations: true });
    expect(screen.getAllByLabelText(/Has my note/)).toHaveLength(2);
    expect(screen.getAllByLabelText(/Has my note/)[0]?.props.onPointerEnter).toBeUndefined();
  });

  it("shows the font error with a retry when the page font fails", async () => {
    const retry = jest.fn();
    setFont({ ready: false, failed: true, retry });
    await renderLines();
    await fireEvent.press(screen.getByText("Try again"));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("shows no font state for a banner-only page", async () => {
    setFont({ ready: false, failed: true });
    await renderLines({}, [{ type: "surah_name", surah: 1, text: "سورة الفاتحة" }]);
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("reports line focus and blur to the caller", async () => {
    const onItemFocus = jest.fn();
    const onItemBlur = jest.fn();
    await renderLines({ onItemFocus, onItemBlur });
    await fireEvent(screen.getByLabelText("1:1"), "focus");
    expect(onItemFocus).toHaveBeenCalledTimes(1);
    await fireEvent(screen.getByLabelText("1:1"), "blur");
    expect(onItemBlur).toHaveBeenCalledTimes(1);
  });

  it("tolerates focus and blur without callbacks", async () => {
    await renderLines();
    await fireEvent(screen.getByLabelText("1:1"), "focus");
    await fireEvent(screen.getByLabelText("1:1"), "blur");
    expect(screen.getByLabelText("1:1")).toBeTruthy();
  });

  describe("on TV", () => {
    beforeEach(() => onPlatform({ isTV: true }));

    it("shows the focused line's note over the page foot until it blurs", async () => {
      annotationsMock.mockReturnValue(
        buildAnnotations({ lineNote: (index) => (index === 0 ? NOTE : null) }),
      );
      await renderLines({ showAnnotations: true });
      expect(screen.queryByText("tv note 1:1")).toBeNull();

      await fireEvent(screen.getByLabelText("1:1, Has my note"), "focus");
      expect(screen.getByText("tv note 1:1")).toBeTruthy();

      // Blurring another line keeps the focused line's note.
      await fireEvent(screen.getByLabelText("1:2"), "blur");
      expect(screen.getByText("tv note 1:1")).toBeTruthy();

      await fireEvent(screen.getByLabelText("1:2"), "focus");
      expect(screen.queryByText("tv note 1:1")).toBeNull();
      await fireEvent(screen.getByLabelText("1:2"), "blur");
      expect(screen.queryByText(/tv note/)).toBeNull();
    });

    it("shows nothing for a focused line when the page has no annotations", async () => {
      await renderLines();
      await fireEvent(screen.getByLabelText("1:1"), "focus");
      expect(screen.queryByText(/tv note/)).toBeNull();
    });

    it("requests no preferred focus on a page without text lines", async () => {
      await renderLines({ tvFocusTarget: "first" }, [
        { type: "surah_name", surah: 1, text: "سورة الفاتحة" },
      ]);
      expect(screen.queryAllByRole("button")).toHaveLength(0);
      expect(screen.getByText("سورة الفاتحة")).toBeTruthy();
    });
  });
});
