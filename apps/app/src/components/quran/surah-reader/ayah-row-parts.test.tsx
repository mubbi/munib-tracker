import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Text } from "react-native";
import { BorderWidth } from "@/constants/theme";
import { parentOf } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";
import { type AyahFocusTracker, AyahFocusTrackerContext } from "./ayah-focus-tracker";
import {
  AyahContinuePill,
  AyahFocusRingIfNeeded,
  AyahHifzPill,
  AyahNumberBadge,
  AyahPlayButton,
  AyahSajdaPill,
  AyahStudyCard,
} from "./ayah-row-parts";

const mockPlayback = { ayah: null as number | null, isPlaying: false, isBuffering: false };
jest.mock("@/components/quran/word-by-word", () => ({
  useQuranPlayback: () => mockPlayback,
}));

let mockDark = false;
jest.mock("@/hooks/use-theme-tokens", () => {
  const actual = jest.requireActual("@/hooks/use-theme-tokens");
  return {
    ...actual,
    useThemeTokens: () => {
      const value = actual.useThemeTokens();
      return mockDark ? { ...value, tokens: { ...value.tokens, isDark: true } } : value;
    },
  };
});

let mockNoteLabel: string | null = null;
jest.mock("@/components/quran/note-hints", () => {
  const { Text: RNText } = require("react-native");
  return {
    useNoteHintLabel: () => mockNoteLabel,
    TvNoteFocusPreview: ({ surah, ayah }: { surah: number; ayah: number }) => (
      <RNText>{`note preview ${surah}:${ayah}`}</RNText>
    ),
  };
});

function withTracker(tracker: { current: AyahFocusTracker } | null, ui: ReactNode) {
  return <AyahFocusTrackerContext.Provider value={tracker}>{ui}</AyahFocusTrackerContext.Provider>;
}

async function renderTvCard(
  props: { preferredFocus?: boolean; readingLabel?: string; ayahNumber?: number } = {},
  tracker: { current: AyahFocusTracker } | null = null,
) {
  const onSelect = jest.fn();
  await renderWithTheme(
    withTracker(
      tracker,
      <AyahStudyCard
        surahNumber={2}
        ayahNumber={props.ayahNumber ?? 5}
        onSelect={onSelect}
        preferredFocus={props.preferredFocus}
        readingLabel={props.readingLabel}
      >
        <Text>card body</Text>
      </AyahStudyCard>,
    ),
  );
  return { onSelect, card: screen.getByRole("button") };
}

describe("ayah row parts", () => {
  beforeEach(() => {
    Object.assign(mockPlayback, { ayah: null, isPlaying: false, isBuffering: false });
    mockNoteLabel = null;
    mockDark = false;
  });

  describe("AyahStudyCard (phone)", () => {
    const cardBorderColor = () => {
      const [card] = screen.container.queryAll(
        (node) =>
          typeof node.type === "string" &&
          flattenStyle(node.props.style).borderWidth === BorderWidth.thin,
      );
      return card ? flattenStyle(card.props.style).borderColor : undefined;
    };

    it("renders a plain card, switching to the accent border while its ayah plays", async () => {
      await renderWithTheme(
        <AyahStudyCard surahNumber={2} ayahNumber={5}>
          <Text>card body</Text>
        </AyahStudyCard>,
      );
      expect(screen.getByText("card body")).toBeTruthy();
      expect(screen.queryByRole("button")).toBeNull();
      const idle = cardBorderColor();

      mockPlayback.ayah = 5;
      await renderWithTheme(
        <AyahStudyCard surahNumber={2} ayahNumber={5}>
          <Text>card body</Text>
        </AyahStudyCard>,
      );
      const playing = cardBorderColor();
      expect(playing).toEqual(expect.any(String));
      expect(playing).not.toBe(idle);
      // Follow along at a glance: the playing card is filled, not just outlined.
      expect(
        flattenStyle(screen.getByTestId("ayah-card-playing").props.style).backgroundColor,
      ).toEqual(expect.any(String));
    });
  });

  describe("AyahStudyCard (TV)", () => {
    it("is one focus target labelled with the reference, reading and note", async () => {
      mockNoteLabel = "Note: tafsir";
      const { card, onSelect } = await renderTvCard({ readingLabel: "Alif Lam Mim" });
      expect(card.props.accessibilityLabel).toBe("2:5, Alif Lam Mim, Note: tafsir");
      expect(card.props.accessibilityHint).toBe("Opens actions");
      expect(card.props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
      await fireEvent.press(card);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("omits empty label parts and marks the playing ayah selected", async () => {
      mockPlayback.ayah = 5;
      const { card } = await renderTvCard();
      expect(card.props.accessibilityLabel).toBe("2:5");
      expect(card.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    });

    it("shows the note preview only while focused", async () => {
      mockNoteLabel = "Note";
      const tracker = { current: { focused: null, prevPlaying: null } as AyahFocusTracker };
      const { card } = await renderTvCard({}, tracker);
      expect(screen.queryByText("note preview 2:5")).toBeNull();
      await act(async () => fireEvent(card, "focus"));
      expect(screen.getByText("note preview 2:5")).toBeTruthy();
      expect(tracker.current.focused).toBe(5);
      await act(async () => fireEvent(card, "blur"));
      expect(screen.queryByText("note preview 2:5")).toBeNull();
      expect(tracker.current.focused).toBeNull();
    });

    it("keeps another card's focus on blur and works without a tracker", async () => {
      const tracker = { current: { focused: 9, prevPlaying: null } as AyahFocusTracker };
      const { card } = await renderTvCard({}, tracker);
      await act(async () => fireEvent(card, "blur"));
      expect(tracker.current.focused).toBe(9);

      await renderTvCard({ ayahNumber: 6 }, null);
      const lone = screen.getAllByRole("button").at(-1);
      if (!lone) throw new Error("no card");
      await act(async () => fireEvent(lone, "focus"));
      await act(async () => fireEvent(lone, "blur"));
      // No note label → focusing never mounts a preview.
      expect(screen.queryByText(/note preview/)).toBeNull();
    });

    it("requests preferred focus when asked", async () => {
      const { card } = await renderTvCard({ preferredFocus: true });
      expect(card.props.hasTVPreferredFocus).toBe(true);
    });

    it("follows along when focus rested on the previously playing card", async () => {
      mockPlayback.ayah = 5;
      const tracker = { current: { focused: 4, prevPlaying: 4 } };
      const { card } = await renderTvCard({}, tracker);
      expect(card.props.hasTVPreferredFocus).toBe(true);
    });

    it.each([
      ["focus is elsewhere", { focused: 3, prevPlaying: 4 }, 5],
      ["nothing is focused", { focused: null, prevPlaying: 4 }, 5],
      ["the card already has focus", { focused: 5, prevPlaying: 5 }, 5],
      ["another ayah is playing", { focused: 4, prevPlaying: 4 }, 7],
    ])("does not steal focus when %s", async (_label, focus, playing) => {
      mockPlayback.ayah = playing;
      const { card } = await renderTvCard({}, { current: focus });
      expect(card.props.hasTVPreferredFocus).toBeUndefined();
    });

    it("does not follow without a tracker", async () => {
      mockPlayback.ayah = 5;
      const { card } = await renderTvCard({}, null);
      expect(card.props.hasTVPreferredFocus).toBeUndefined();
    });
  });

  it("AyahNumberBadge speaks 'Ayah N'", async () => {
    await renderWithTheme(<AyahNumberBadge ayahNumber={12} />);
    expect(screen.getByLabelText("Ayah 12")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
  });

  it("AyahSajdaPill shows the sign and label", async () => {
    await renderWithTheme(<AyahSajdaPill />);
    expect(screen.getByTestId("ayah-sajda-pill").props.accessibilityLabel).toBe("Sajda ayah");
    expect(screen.getByText("۩ Sajda ayah")).toBeTruthy();
  });

  it.each([
    ["memorized", "Memorized"],
    ["review", "Needs review"],
  ] as const)("AyahHifzPill labels %s", async (status, label) => {
    await renderWithTheme(<AyahHifzPill status={status} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  describe("AyahPlayButton", () => {
    it("offers play for an idle ayah", async () => {
      const onPlay = jest.fn();
      await renderWithTheme(<AyahPlayButton ayahNumber={3} onPlay={onPlay} />);
      const button = screen.getByLabelText("Play ayah 3");
      expect(screen.getByText("Play")).toBeTruthy();
      await fireEvent.press(button);
      expect(onPlay).toHaveBeenCalledTimes(1);
    });

    it("offers pause while this ayah plays", async () => {
      Object.assign(mockPlayback, { ayah: 3, isPlaying: true });
      await renderWithTheme(<AyahPlayButton ayahNumber={3} onPlay={jest.fn()} />);
      const button = screen.getByLabelText("Pause verse");
      expect(button.props.accessibilityState).toEqual(
        expect.objectContaining({ selected: true, busy: false }),
      );
      expect(screen.getByText("Pause")).toBeTruthy();
    });

    it("shows buffering for this ayah", async () => {
      Object.assign(mockPlayback, { ayah: 3, isBuffering: true });
      await renderWithTheme(<AyahPlayButton ayahNumber={3} onPlay={jest.fn()} />);
      expect(screen.getByLabelText("Play ayah 3").props.accessibilityState).toEqual(
        expect.objectContaining({ busy: true }),
      );
    });

    it("ignores another ayah's playback", async () => {
      Object.assign(mockPlayback, { ayah: 4, isPlaying: true, isBuffering: true });
      await renderWithTheme(<AyahPlayButton ayahNumber={3} onPlay={jest.fn()} />);
      expect(screen.getByLabelText("Play ayah 3").props.accessibilityState).toEqual(
        expect.objectContaining({ selected: false, busy: false }),
      );
    });
  });

  describe("AyahContinuePill", () => {
    it("shows on the highlighted (resume) ayah", async () => {
      await renderWithTheme(<AyahContinuePill ayahNumber={3} highlighted />);
      expect(screen.getByText("Continue reading")).toBeTruthy();
    });

    it("hides when not highlighted", async () => {
      await renderWithTheme(<AyahContinuePill ayahNumber={3} />);
      expect(screen.queryByText("Continue reading")).toBeNull();
    });

    it("hides while that ayah plays", async () => {
      mockPlayback.ayah = 3;
      await renderWithTheme(<AyahContinuePill ayahNumber={3} highlighted />);
      expect(screen.queryByText("Continue reading")).toBeNull();
    });

    it("uses a stronger tint in dark mode", async () => {
      const pillBackground = () =>
        flattenStyle(parentOf(screen.getByText("Continue reading")).props.style).backgroundColor;
      await renderWithTheme(<AyahContinuePill ayahNumber={3} highlighted />);
      const light = pillBackground();
      mockDark = true;
      await renderWithTheme(<AyahContinuePill ayahNumber={3} highlighted />);
      const dark = pillBackground();
      expect(light).toEqual(expect.any(String));
      expect(dark).not.toBe(light);
    });
  });

  describe("AyahFocusRingIfNeeded", () => {
    const ringCount = () =>
      screen.container.queryAll(
        (node) =>
          typeof node.type === "string" && flattenStyle(node.props.style).pointerEvents === "none",
      ).length;

    it("rings the highlighted ayah", async () => {
      await renderWithTheme(<AyahFocusRingIfNeeded ayahNumber={3} highlighted />);
      expect(ringCount()).toBe(1);
    });

    it("has no ring when not highlighted or while playing", async () => {
      await renderWithTheme(<AyahFocusRingIfNeeded ayahNumber={3} />);
      expect(ringCount()).toBe(0);
      mockPlayback.ayah = 3;
      await renderWithTheme(<AyahFocusRingIfNeeded ayahNumber={3} highlighted />);
      expect(ringCount()).toBe(0);
    });
  });
});
