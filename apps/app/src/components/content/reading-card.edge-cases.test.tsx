import { act, fireEvent, screen } from "@testing-library/react-native";

import { ReadingCard, type ReadingItem } from "@/components/content/reading-card";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { renderWithTheme } from "@/test-support/render";
import { setReadingDisplayState } from "@/test-support/settings";
import { flattenStyle } from "@/test-support/style";

const mockSizes = { override: null as null | { arabic: number; translation: number } };

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/stores/continue-store", () => ({ recordContinueActivity: jest.fn() }));
jest.mock("@/components/content/reading-tts-button", () => {
  const { Text } = require("react-native");
  return {
    ReadingTtsButton: (props: {
      id: string;
      title: string;
      arabic: string;
      transliteration: string;
      translation: string;
    }) => (
      <Text testID="tts">
        {[props.id, props.title, props.arabic, props.transliteration, props.translation].join("|")}
      </Text>
    ),
  };
});
jest.mock("@/components/ui/context-menu", () => {
  const { Pressable, View } = require("react-native");
  return {
    ContextMenu: ({
      actions,
      onAction,
      children,
    }: {
      actions: { id: string }[];
      onAction: (id: string) => void;
      children: unknown;
    }) => (
      <View>
        {actions.map((action) => (
          <Pressable
            key={action.id}
            accessibilityLabel={`menu:${action.id}`}
            onPress={() => onAction(action.id)}
          />
        ))}
        {children}
      </View>
    ),
  };
});
jest.mock("@/lib/reading-typography", () => {
  const actual = jest.requireActual("@/lib/reading-typography");
  return {
    ...actual,
    resolveReadingFontSizes: (...args: unknown[]) =>
      mockSizes.override
        ? { ...mockSizes.override, transliteration: mockSizes.override.translation }
        : actual.resolveReadingFontSizes(...args),
  };
});

const ARABIC = "بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا";

function shareCard(gesturePending = false) {
  return {
    share: jest.fn(async (_payload: unknown) => undefined),
    isSharing: () => false,
    isGesturePending: () => gesturePending,
    SnapshotHost: null,
  } as unknown as NonNullable<Parameters<typeof ReadingCard>[0]["shareCard"]>;
}

type Props = Parameters<typeof ReadingCard>[0];

async function renderCard(item: ReadingItem, overrides: Partial<Props> = {}) {
  const card = overrides.shareCard ?? shareCard();
  await renderWithTheme(<ReadingCard item={item} shareCard={card} {...overrides} />);
  return card;
}

async function shareFromMenu() {
  await fireEvent.press(screen.getByLabelText("menu:share"));
  await act(async () => {});
}

beforeEach(async () => {
  resetAudioPlayerMock();
  mockSizes.override = null;
  await setReadingDisplayState({ showTransliteration: true, showTranslation: true });
});

describe("ReadingCard share key and labels", () => {
  it("keys an id-less reading by its reference and labels it by the reference", async () => {
    const card = await renderCard({ arabic: ARABIC, translation: "x", reference: "Muslim 1" });
    await shareFromMenu();
    expect(card.share).toHaveBeenCalledWith(
      expect.objectContaining({ shareKey: "Muslim 1", contentLabel: "Muslim 1" }),
    );
  });

  it("falls back to the source screen for the share key", async () => {
    const card = await renderCard({ arabic: ARABIC, translation: "x" }, { sourceHref: "/duroods" });
    await shareFromMenu();
    expect(card.share).toHaveBeenCalledWith(
      expect.objectContaining({ shareKey: "/duroods", contentLabel: undefined }),
    );
  });

  it("uses a generic share key when nothing identifies the reading", async () => {
    const card = await renderCard({ arabic: ARABIC, translation: "x" });
    await shareFromMenu();
    expect(card.share).toHaveBeenCalledWith(expect.objectContaining({ shareKey: "reading" }));
  });

  it("captions Share while a gesture-gated share waits for a tap", async () => {
    await renderCard({ id: "d", arabic: ARABIC, translation: "x" }, { shareCard: shareCard(true) });
    expect(screen.getByText("Tap to share")).toBeTruthy();
  });
});

describe("ReadingCard audio fallbacks", () => {
  it("plays an untitled, id-less recording as a generic track", async () => {
    await renderCard({ arabic: ARABIC, translation: "x", audioUri: "https://x/a.mp3" });
    await fireEvent.press(screen.getByLabelText("Play"));
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [{ id: "reading", title: "", subtitle: undefined, uri: "https://x/a.mp3" }],
      0,
      undefined,
    );
  });
});

describe("ReadingCard text-to-speech", () => {
  it("passes trimmed text and generic id / title fallbacks", async () => {
    await renderCard({ arabic: `  ${ARABIC} `, translation: " Meaning " }, { enableTts: true });
    expect(screen.getByTestId("tts").props.children).toBe(`reading||${ARABIC}||Meaning`);
  });

  it("titles TTS by the reference when the reading has no title", async () => {
    await renderCard(
      { id: "z", arabic: "", transliteration: " Subhan Allah ", translation: "", reference: "R" },
      { enableTts: true },
    );
    expect(screen.getByTestId("tts").props.children).toBe("z|R||Subhan Allah|");
  });

  it("offers TTS for a meaning-only reading", async () => {
    await renderCard({ arabic: " ", translation: "Glory be to Allah" }, { enableTts: true });
    expect(screen.getByTestId("tts").props.children).toBe("reading||||Glory be to Allah");
  });

  it("hides TTS when there is nothing to speak", async () => {
    await renderCard({ arabic: " ", transliteration: " ", translation: " " }, { enableTts: true });
    expect(screen.queryByTestId("tts")).toBeNull();
  });
});

describe("ReadingCard layout fallbacks", () => {
  it("skips empty Arabic lines in the reading and its variants", async () => {
    await renderCard({
      arabic: "  ",
      translation: "Meaning",
      variants: [{ arabic: " ", translation: "Variant meaning", reference: "Abu Dawud 2" }],
    });
    expect(screen.getByText("Meaning")).toBeTruthy();
    expect(screen.getByText("Variant meaning")).toBeTruthy();
    expect(screen.queryByText(ARABIC)).toBeNull();
    expect(screen.getByText("Alternate authentic wording")).toBeTruthy();
  });

  it("uses the theme text styles when no reading size resolves", async () => {
    mockSizes.override = { arabic: 0, translation: 0 };
    await renderCard({
      arabic: ARABIC,
      transliteration: "Bismika",
      translation: "Meaning",
      variants: [{ arabic: "اللَّهُمَّ", transliteration: "Allahumma", translation: "O Allah" }],
    });
    for (const text of [ARABIC, "Bismika", "Meaning", "اللَّهُمَّ", "Allahumma", "O Allah"]) {
      const style = flattenStyle(screen.getByText(text).props.style);
      // The ThemedText type's own size stays; no 0 override is applied.
      expect(style.fontSize).toEqual(expect.any(Number));
      expect(style.fontSize).not.toBe(0);
    }
  });

  it("applies the resolved reading sizes", async () => {
    mockSizes.override = { arabic: 40, translation: 21 };
    await renderCard({
      arabic: ARABIC,
      transliteration: "Bismika",
      translation: "Meaning",
      variants: [{ arabic: "اللَّهُمَّ", transliteration: "Allahumma", translation: "O Allah" }],
    });
    for (const text of [ARABIC, "اللَّهُمَّ"]) {
      expect(flattenStyle(screen.getByText(text).props.style)).toMatchObject({
        fontSize: 40,
        writingDirection: "rtl",
      });
    }
    for (const text of ["Bismika", "Meaning", "Allahumma", "O Allah"]) {
      expect(flattenStyle(screen.getByText(text).props.style).fontSize).toBe(21);
    }
  });
});
