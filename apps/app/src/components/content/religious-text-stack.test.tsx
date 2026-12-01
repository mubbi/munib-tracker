import { screen } from "@testing-library/react-native";

import { ReligiousTextStack } from "@/components/content/religious-text-stack";
import { resetRecitation, setRecitation } from "@/test-support/recitation-follow";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);

describe("ReligiousTextStack", () => {
  it("renders nothing without text", async () => {
    const { toJSON } = await renderWithTheme(<ReligiousTextStack />);
    expect(toJSON()).toBeNull();
  });

  it("renders Arabic, transliteration and translation", async () => {
    await renderWithTheme(
      <ReligiousTextStack
        arabic="سُبْحَانَ اللَّهِ"
        transliteration="Subhan Allah"
        translation="Glory be to Allah"
        surface="dua_zikr"
      />,
    );
    expect(screen.getByText("سُبْحَانَ اللَّهِ")).toBeTruthy();
    expect(screen.getByText("Subhan Allah")).toBeTruthy();
    expect(screen.getByText("Glory be to Allah")).toBeTruthy();
  });

  describe("recitation follow-along", () => {
    beforeEach(resetRecitation);

    it("bands a single ayah and chips the word being recited", async () => {
      await renderWithTheme(
        <ReligiousTextStack arabic="قُلْ هُوَ ٱللَّهُ أَحَدٌ" quranRef={{ surah: 112, ayahFrom: 1 }} />,
      );
      expect(screen.queryByTestId("religious-text-reciting")).toBeNull();
      await setRecitation({ ayahKey: "112:1", reciting: true, position: 2.5, duration: 4 });
      expect(screen.getByTestId("religious-text-reciting")).toBeTruthy();
      expect(screen.getByTestId("recited-word")).toHaveTextContent("ٱللَّهُ");
    });

    it("bands a joined span while any of its ayahs plays, without word chips", async () => {
      await renderWithTheme(
        <ReligiousTextStack arabic="joined span" quranRef={{ surah: 2, ayahFrom: 1, ayahTo: 5 }} />,
      );
      await setRecitation({ ayahKey: "2:3", reciting: true, position: 1, duration: 4 });
      expect(screen.getByTestId("religious-text-reciting")).toBeTruthy();
      expect(screen.queryByTestId("recited-word")).toBeNull();
      await setRecitation({ ayahKey: "2:6", reciting: true, position: 1, duration: 4 });
      expect(screen.queryByTestId("religious-text-reciting")).toBeNull();
    });
  });

  it("renders a compact translation-only stack", async () => {
    await renderWithTheme(<ReligiousTextStack translation="Glory be to Allah" compact />);
    expect(screen.getByText("Glory be to Allah")).toBeTruthy();
    expect(screen.queryByText("Subhan Allah")).toBeNull();
  });
});
