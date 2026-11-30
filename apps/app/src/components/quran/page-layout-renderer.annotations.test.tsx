import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { PageLayoutRenderer } from "@/components/quran/page-layout-renderer";
import { annotationTint } from "@/lib/quran-notes/annotation-colors";
import { quranNotesStore } from "@/stores/quran-notes-store";
import { buildAyah } from "@/test-support/fixtures/quran";
import { setPlatform, usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

let mockFineHover = false;
jest.mock("@/hooks/use-fine-pointer-hover", () => ({
  useFinePointerHover: () => mockFineHover,
}));

const IMRAN_1 = buildAyah({ surah: 3, ayah: 1, arabic: "imran-1", page: 50 });
const IMRAN_2 = buildAyah({ surah: 3, ayah: 2, arabic: "imran-2", page: 50 });
const IMRAN_3 = buildAyah({ surah: 3, ayah: 3, arabic: "imran-3", page: 50 });
const PAGE = [IMRAN_1, IMRAN_2, IMRAN_3];
const GOLD = annotationTint("gold", false);

type RendererProps = Parameters<typeof PageLayoutRenderer>[0];

async function renderPage(props: Partial<RendererProps> = {}) {
  await renderWithTheme(
    <PageLayoutRenderer
      ayahs={PAGE}
      arabicSize={28}
      showTransliteration={false}
      showTranslation={false}
      translationDir="ltr"
      secondTranslationDir="ltr"
      page={50}
      showAnnotations
      {...props}
    />,
  );
}

const byRef = (ref: string) => screen.getByLabelText(new RegExp(`^${ref},`));
const background = (ref: string) => flattenStyle(byRef(ref).props.style).backgroundColor;

async function seedNotes() {
  await act(async () => {
    // 3:2 highlighted; 3:3 carries a written note.
    await quranNotesStore.getState().setAyahHighlight(3, 2, "gold");
    await quranNotesStore.getState().save({ surah: 3, ayah: 3, body: "Reflection", tags: [] });
  });
}

beforeEach(async () => {
  mockFineHover = false;
  await AsyncStorage.clear();
  await act(async () => {
    await quranNotesStore.getState().load();
  });
  await seedNotes();
});

describe("PageLayoutRenderer annotations", () => {
  describe("flowing page", () => {
    it("tints highlighted ayahs, keeps the playing highlight, and labels noted ayahs", async () => {
      await renderPage({ highlightAyah: { surah: 3, ayah: 1 } });
      expect(background("3:2")).toBe(GOLD);
      expect(background("3:1")).not.toBe(GOLD);
      expect(background("3:3")).toBeUndefined();
      expect(byRef("3:3").props.accessibilityLabel).toBe("3:3, imran-3, Has my note");
      expect(flattenStyle(byRef("3:3").props.style).textDecorationLine).toBe("underline");
      // No press handler → no "Opens actions" hint.
      expect(byRef("3:1").props.accessibilityHint).toBeUndefined();
    });

    it("adds hover handlers to noted ayahs on desktop web", async () => {
      mockFineHover = true;
      const restore = setPlatform({ OS: "web" });
      try {
        await renderPage();
        expect(typeof byRef("3:3").props.onPointerEnter).toBe("function");
        expect(byRef("3:2").props.onPointerEnter).toBeUndefined();
      } finally {
        restore();
      }
    });
  });

  describe("interleaved blocks", () => {
    it("tints highlighted blocks and reports focus to the reader", async () => {
      const onItemFocus = jest.fn();
      const onItemBlur = jest.fn();
      await renderPage({
        showTranslation: true,
        translation: { "1": "one", "2": "two" },
        secondTranslation: { "1": "واحد" },
        translationSize: 18,
        secondTranslationDir: "rtl",
        onItemFocus,
        onItemBlur,
      });
      expect(background("3:2")).toBe(GOLD);
      expect(background("3:1")).not.toBe(GOLD);
      expect(byRef("3:1").props.accessibilityHint).toBeUndefined();
      const second = flattenStyle(screen.getByText("واحد").props.style);
      expect(second.fontSize).toBe(18);
      expect(second.writingDirection).toBe("rtl");

      await act(async () => fireEvent(byRef("3:1"), "focus"));
      await act(async () => fireEvent(byRef("3:1"), "blur"));
      expect(onItemFocus).toHaveBeenCalledTimes(1);
      expect(onItemBlur).toHaveBeenCalledTimes(1);
    });

    it("tolerates focus without reader callbacks", async () => {
      await renderPage({
        showTranslation: true,
        translation: { "1": "one" },
        secondTranslation: { "1": "uno" },
      });
      const second = flattenStyle(screen.getByText("uno").props.style);
      expect(second.fontSize).not.toBe(18);
      expect(second.writingDirection).not.toBe("rtl");
      await act(async () => fireEvent(byRef("3:1"), "focus"));
      await act(async () => fireEvent(byRef("3:1"), "blur"));
      expect(byRef("3:1")).toBeTruthy();
    });

    it("presses without an ayah handler", async () => {
      await renderPage({ showTranslation: true, translation: { "1": "one" } });
      await fireEvent.press(byRef("3:1"));
      expect(byRef("3:1")).toBeTruthy();
    });

    describe("on TV", () => {
      usePlatform({ isTV: true });

      it("shows the focused block's note inline and hides it on blur", async () => {
        const onItemFocus = jest.fn();
        await renderPage({
          showTranslation: true,
          translation: { "3": "three" },
          onItemFocus,
        });
        expect(screen.queryByTestId("tv-note-focus-preview")).toBeNull();
        await act(async () => fireEvent(byRef("3:3"), "focus"));
        expect(screen.getByTestId("tv-note-focus-preview")).toBeTruthy();
        expect(onItemFocus).toHaveBeenCalled();
        await act(async () => fireEvent(byRef("3:3"), "blur"));
        expect(screen.queryByTestId("tv-note-focus-preview")).toBeNull();

        // A focused block without a note shows no preview.
        await act(async () => fireEvent(byRef("3:2"), "focus"));
        expect(screen.queryByTestId("tv-note-focus-preview")).toBeNull();
      });
    });
  });

  describe("TV flowing paragraph", () => {
    usePlatform({ isTV: true });

    it("tints highlighted ayah runs inside the one focus stop", async () => {
      await renderPage({ highlightAyah: { surah: 3, ayah: 1 } });
      const paragraph = byRef("3:1");
      expect(paragraph.props.accessibilityHint).toBeUndefined();
      const runs = screen
        .getAllByText(/^imran-/)
        .map((node) => flattenStyle(node.props.style).backgroundColor);
      expect(runs[1]).toBe(GOLD);
      expect(runs[0]).not.toBe(GOLD);
      expect(runs[2]).toBeUndefined();
      // No press handler: Select is a no-op.
      await fireEvent.press(paragraph);
      expect(byRef("3:1")).toBeTruthy();
    });
  });
});
