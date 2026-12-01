import type { QuranWord } from "@munib-tracker/shared/types";
import { renderHook } from "@testing-library/react-native";
import { useAudioFollowAlong } from "@/components/quran/surah-reader/use-audio-follow-along";
import { resetRecitation, setRecitation } from "@/test-support/recitation-follow";

const words = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ position: i + 1 }) as unknown as QuranWord);

type Props = Parameters<typeof useAudioFollowAlong>[0];

function props(overrides: Partial<Props> = {}): Props {
  return {
    surahNumber: 2,
    playingAyahNumber: 1,
    showWordByWord: true,
    wordByWordByAyah: { "1": words(4) },
    ...overrides,
  };
}

async function setup(overrides: Partial<Props> = {}) {
  return renderHook((p: Props) => useAudioFollowAlong(p), { initialProps: props(overrides) });
}

describe("useAudioFollowAlong", () => {
  beforeEach(resetRecitation);

  it("tracks the previously playing ayah for the TV focus tracker", async () => {
    const { result, rerender } = await setup({ playingAyahNumber: 3 });
    expect(result.current.ayahFocusRef.current).toEqual({ focused: null, prevPlaying: 3 });
    await rerender(props({ playingAyahNumber: null }));
    expect(result.current.ayahFocusRef.current.prevPlaying).toBeNull();
  });

  it("follows the recited word of the playing ayah in word-by-word view", async () => {
    const { result } = await setup();
    await setRecitation({ ayahKey: "2:1", reciting: true, position: 5, duration: 8 });
    expect(result.current.activeWordIndex).toBe(2);
  });

  it.each([
    ["word-by-word is off", { showWordByWord: false }],
    ["nothing of this surah is playing", { playingAyahNumber: null }],
    ["the ayah has no words to split", { wordByWordByAyah: {} }],
  ])("has no active word when %s", async (_label, overrides) => {
    const { result } = await setup(overrides);
    await setRecitation({ ayahKey: "2:1", reciting: true, position: 5, duration: 8 });
    expect(result.current.activeWordIndex).toBeNull();
  });
});
