import { fireEvent, screen } from "@testing-library/react-native";

import QuranMushafScreen from "@/app/quran/mushaf/[layout]/[page]";
import { useIndoPakPack } from "@/hooks/use-indopak-pack";
import { indoPakAyahText } from "@/lib/indopak/layout";
import { getSurahAyahs } from "@/lib/quran";
import { defined } from "@/test-support/assert";
import { buildIndoPakPack } from "@/test-support/fixtures/quran";
import { resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { renderWithQueryClient } from "@/test-support/render";

jest.mock("expo-router", () => {
  const mocks = require("@/test-support/mocks/expo-router");
  return { ...mocks.expoRouterMock, Redirect: mocks.MockRedirect };
});
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
// The pager is a plain column here: every mounted page renders in place.
jest.mock("@/components/quran/pager-view", () => {
  const { createElement, forwardRef: mockForwardRef } = require("react");
  const { View: MockView } = require("react-native");
  const Pager = mockForwardRef(({ children }: { children: unknown }, _ref: unknown) =>
    createElement(MockView, { testID: "pager" }, children),
  );
  return { __esModule: true, default: Pager };
});
// The ayah sheet shows the Arabic it is handed.
jest.mock("@/components/quran/ayah-action-sheet", () => {
  const { Text: MockText } = require("react-native");
  return {
    AyahActionSheet: ({ visible, arabic }: { visible: boolean; arabic?: string }) =>
      visible ? <MockText testID="ayah-sheet-arabic">{arabic}</MockText> : null,
  };
});
jest.mock("@/hooks/use-indopak-pack", () => ({ useIndoPakPack: jest.fn() }));
jest.mock("@/hooks/use-qcf-page-font", () => ({ useQcfPageFont: jest.fn() }));
jest.mock("@/hooks/use-glyph-page-font", () => ({ useGlyphPageFont: jest.fn() }));
jest.mock("@/hooks/use-share-content-card", () => ({
  ...jest.requireActual("@/hooks/use-share-content-card"),
  useShareContentCard: () => ({ share: jest.fn(), SnapshotHost: null }),
}));
jest.mock("@/hooks/use-quran-reading-recorder", () => ({
  useQuranReadingRecorder: () => ({
    resume: jest.fn(),
    pause: jest.fn(),
    tick: jest.fn(),
    noteAyahRange: jest.fn(),
    notePage: jest.fn(),
  }),
}));

const packHook = jest.mocked(useIndoPakPack);
const PACK_URL = process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
const FONT = { ready: true, failed: false, retry: () => {}, basmalaFontFamily: "QCF_BSML" };

function servePack(pack: ReturnType<typeof buildIndoPakPack>) {
  packHook.mockReturnValue({
    available: true,
    script: pack.layout.script,
    text: pack.text,
    layout: pack.layout,
    fontReady: true,
    loading: false,
    failed: false,
    retry: jest.fn(),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetAudioPlayerMock();
  process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = "https://cdn.jsdelivr.net/gh/o/r@v1";
  const fonts = jest.requireMock("@/hooks/use-qcf-page-font");
  fonts.useQcfPageFont.mockReturnValue({ ...FONT, fontFamily: "QCF_P002" });
  jest.requireMock("@/hooks/use-glyph-page-font").useGlyphPageFont.mockReturnValue({
    ...FONT,
    fontFamily: "QPC1_P2",
  });
});

afterAll(() => {
  if (PACK_URL === undefined) delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
  else process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = PACK_URL;
});

describe("Mushaf print reader", () => {
  it("sends the user to the page list when the build hosts no pack", async () => {
    delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
    servePack(buildIndoPakPack());
    setMockSearchParams({ layout: "indopak-15", page: "2" });
    await renderWithQueryClient(<QuranMushafScreen />);
    expect(screen.getByText("redirect:/quran/pages")).toBeTruthy();
  });

  it("sends the user to the page list for a print it doesn't know", async () => {
    servePack(buildIndoPakPack());
    setMockSearchParams({ layout: "maghribi-15", page: "2" });
    await renderWithQueryClient(<QuranMushafScreen />);
    expect(screen.getByText("redirect:/quran/pages")).toBeTruthy();
  });

  it("reads an Indo-Pak print and opens a tapped ayah in Indo-Pak script", async () => {
    const pack = buildIndoPakPack();
    servePack(pack);
    setMockSearchParams({ layout: "indopak-15", page: "2" });
    await renderWithQueryClient(<QuranMushafScreen />);
    expect(packHook).toHaveBeenCalledWith("indopak-15", true);
    await fireEvent.press(screen.getByText("w2_3a"));
    expect(screen.getByTestId("ayah-sheet-arabic")).toHaveTextContent(
      defined(indoPakAyahText(pack.text, 2, 3), "2:3"),
    );
  });

  it("reads a glyph print with the Madani renderer and opens ayahs in Uthmani", async () => {
    servePack(buildIndoPakPack({ id: "madani-v1", script: "qpc-v1" }));
    setMockSearchParams({ layout: "madani-v1", page: "2" });
    await renderWithQueryClient(<QuranMushafScreen />);
    // Pages 1 and 2 are both mounted (the pager keeps neighbours).
    expect(screen.getAllByTestId("mushaf-lines")).toHaveLength(2);
    const uthmani = defined(getSurahAyahs(2)[2], "2:3").arabic;
    // Screen readers hear the Uthmani text on the glyph line; the sheet shows it too.
    await fireEvent.press(screen.getByLabelText(new RegExp(uthmani)));
    expect(screen.getByTestId("ayah-sheet-arabic")).toHaveTextContent(uthmani);
  });
});
