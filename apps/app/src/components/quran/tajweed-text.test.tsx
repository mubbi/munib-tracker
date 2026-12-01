import type { TajweedSegment } from "@munib-tracker/shared/types";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { TajweedText } from "@/components/quran/tajweed-text";
import { ARABIC_ZWJ } from "@/lib/arabic-text-join";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

const segments: TajweedSegment[] = [{ text: "بِسْ", rule: "ghunnah" }, { text: "مِ" }];

async function renderTajweed(
  props: {
    fallback?: string;
    segments?: TajweedSegment[] | null;
    recitedWord?: number | null;
  } = {},
) {
  return await renderWithTheme(
    <TajweedText
      fallback={props.fallback ?? "بِسْمِ اللَّهِ"}
      fontSize={24}
      segments={props.segments}
      recitedWord={props.recitedWord}
    />,
  );
}

describe("TajweedText", () => {
  describe("recitation follow-along", () => {
    it("puts the recited word of the plain Arabic on a chip", async () => {
      await renderTajweed({ fallback: "قُلْ هُوَ ٱللَّهُ أَحَدٌ", recitedWord: 2 });
      expect(screen.getByTestId("recited-word")).toHaveTextContent("ٱللَّهُ");
    });

    it("cuts the recited word out of its tajweed run, keeping the joining ZWJ", async () => {
      await renderTajweed({
        segments: [{ text: "بِسْمِ ٱللَّ", rule: "ghunnah" }, { text: "هِ" }],
        recitedWord: 1,
      });
      // The word spans both runs: one chip piece in each, the ZWJ still trailing the first.
      const chips = screen.getAllByTestId("recited-word");
      expect(chips).toHaveLength(2);
      expect(chips[0]).toHaveTextContent(`ٱللَّ${ARABIC_ZWJ}`);
      expect(chips[1]).toHaveTextContent("هِ");
    });

    it("draws no chip without a recited word", async () => {
      await renderTajweed({ segments, recitedWord: null });
      expect(screen.queryByTestId("recited-word")).toBeNull();
    });
  });

  it("renders fallback Arabic when segments are missing", async () => {
    await renderTajweed({ fallback: "قُلْ هُوَ ٱللَّهُ أَحَدٌ" });
    await waitFor(() => {
      expect(screen.getByText("قُلْ هُوَ ٱللَّهُ أَحَدٌ")).toBeTruthy();
    });
  });

  it("renders fallback Arabic when segments are empty", async () => {
    await renderTajweed({ fallback: "fallback ayah", segments: [] });
    await waitFor(() => {
      expect(screen.getByText("fallback ayah")).toBeTruthy();
    });
  });

  it("toggles a tajweed tooltip when a colored segment is pressed", async () => {
    await renderTajweed({ segments });

    await waitFor(() => {
      expect(screen.getByText(`بِسْ${ARABIC_ZWJ}`)).toBeTruthy();
    });
    expect(screen.getByText("مِ")).toBeTruthy();
    expect(screen.queryByText("Ghunnah — Nasal sound — 2 beats")).toBeNull();

    await fireEvent.press(screen.getByLabelText("Ghunnah — Nasal sound — 2 beats"));
    expect(screen.getByText("Ghunnah — Nasal sound — 2 beats")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Ghunnah — Nasal sound — 2 beats"));
    expect(screen.queryByText("Ghunnah — Nasal sound — 2 beats")).toBeNull();
  });

  it("clears the tooltip when the surrounding ayah text is pressed", async () => {
    await renderTajweed({ segments });

    await waitFor(() => {
      expect(screen.getByLabelText("Ghunnah — Nasal sound — 2 beats")).toBeTruthy();
    });

    await fireEvent.press(screen.getByLabelText("Ghunnah — Nasal sound — 2 beats"));
    expect(screen.getByText("Ghunnah — Nasal sound — 2 beats")).toBeTruthy();

    await fireEvent.press(screen.getByText("مِ"));
    expect(screen.queryByText("Ghunnah — Nasal sound — 2 beats")).toBeNull();
  });

  it("shows the tooltip on hover when a fine pointer is available on web", async () => {
    const listeners = new Set<(event: { matches: boolean }) => void>();
    const media = {
      matches: true,
      addEventListener: jest.fn(
        (_type: string, listener: (event: { matches: boolean }) => void) => {
          listeners.add(listener);
        },
      ),
      removeEventListener: jest.fn(
        (_type: string, listener: (event: { matches: boolean }) => void) => {
          listeners.delete(listener);
        },
      ),
    };
    const matchMedia = jest.fn(() => media);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMedia,
    });
    const restorePlatform = setPlatform({ OS: "web" });

    try {
      const { unmount } = await renderTajweed({ segments });
      await waitFor(() => {
        expect(matchMedia).toHaveBeenCalledWith("(hover: hover) and (pointer: fine)");
      });

      await fireEvent(screen.getByLabelText("Ghunnah — Nasal sound — 2 beats"), "mouseEnter");
      expect(screen.getByText("Ghunnah — Nasal sound — 2 beats")).toBeTruthy();

      await fireEvent(screen.getByLabelText("Ghunnah — Nasal sound — 2 beats"), "mouseLeave");
      expect(screen.queryByText("Ghunnah — Nasal sound — 2 beats")).toBeNull();

      media.matches = false;
      await act(() => {
        for (const listener of listeners) listener({ matches: false });
      });

      await unmount();
      expect(media.removeEventListener).toHaveBeenCalled();
    } finally {
      restorePlatform();
    }
  });
});
