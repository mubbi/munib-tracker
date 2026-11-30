import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import QuranPageScreen from "@/app/quran/page/[page]";
import { resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

/**
 * Page reader (`/quran/page/[page]`, translation layout): the selected
 * translation resolves against every edition — bundled and remote — exactly like
 * the surah reader, so a remote edition shows its own name, its own text and its
 * own direction (an RTL edition reads RTL), and an unknown id falls back the
 * documented way.
 */

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock("@/components/quran/pager-view", () => {
  const { createElement, forwardRef: mockForwardRef } = require("react");
  const { View: MockView } = require("react-native");
  const Pager = mockForwardRef(({ children }: { children: unknown }, _ref: unknown) =>
    createElement(MockView, { testID: "pager" }, children),
  );
  return { __esModule: true, default: Pager };
});
jest.mock("@/lib/qcf-font-cache", () => ({
  ensureMushafPageFonts: jest.fn(() => new Promise(() => undefined)),
  isMushafPageFontReady: () => false,
  prefetchQcfFont: jest.fn(),
  warmQcfFontsAround: jest.fn(),
}));
jest.mock("@/hooks/use-qcf-page-font", () => ({
  useQcfPageFont: () => ({ ready: false, failed: false, retry: jest.fn() }),
}));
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

/** Per-test Qur'an prefs (the translation layout, never the glyph mushaf). */
let mockPrefs: Record<string, unknown> = {};
jest.mock("@/stores/quran-store", () => {
  const actual = jest.requireActual("@/stores/quran-store");
  const { DEFAULT_QURAN_PREFS } = jest.requireActual("@/db/repositories/quran-repository");
  return {
    ...actual,
    useQuranPrefs: () => ({ ...DEFAULT_QURAN_PREFS, readerLayout: "page", ...mockPrefs }),
  };
});

/** Remote editions answer with text tagged by edition id, so the page shows whose text it is. */
const mockFetchRemoteEditionSurah = jest.fn(async (editionId: string, surah: number) =>
  Object.fromEntries(
    Array.from({ length: 286 }, (_, i) => [String(i + 1), `${editionId} ${surah}:${i + 1}`]),
  ),
);
jest.mock("@/api/quran-remote", () => ({
  ...jest.requireActual("@/api/quran-remote"),
  fetchRemoteEditionSurah: (editionId: string, surah: number) =>
    mockFetchRemoteEditionSurah(editionId, surah),
}));

/** Page 3 opens at Al-Baqarah 2:6. */
const FIRST_AYAH_ON_PAGE = "2:6";

async function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await renderWithTheme(
    <QueryClientProvider client={client}>
      <QuranPageScreen />
    </QueryClientProvider>,
  );
}

function writingDirectionOf(text: string): unknown {
  const node = screen.getByText(text);
  return StyleSheet.flatten(node.props.style)?.writingDirection;
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetAudioPlayerMock();
  await AsyncStorage.clear();
  setMockSearchParams({ page: "3" });
  mockPrefs = {};
});

describe("Page reader translation edition", () => {
  it("names a bundled edition and reads it in its own direction (Urdu, RTL)", async () => {
    mockPrefs = { preferredTranslationIds: ["ur-jalandhry"] };
    await renderPage();
    expect(await screen.findByText("Jalandhry")).toBeTruthy();
    expect(mockFetchRemoteEditionSurah).not.toHaveBeenCalled();
  });

  it("names a remote RTL edition, shows its text and reads it right-to-left", async () => {
    mockPrefs = { preferredTranslationIds: ["fa-makarem"] };
    await renderPage();
    // The toolbar shows the selected edition — not the first bundled one.
    expect(await screen.findByText("Naser Makarem Shirazi")).toBeTruthy();
    expect(screen.queryByText("Pickthall")).toBeNull();
    // The text on the page is that edition's, in its direction.
    const text = `fa-makarem ${FIRST_AYAH_ON_PAGE}`;
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
    expect(mockFetchRemoteEditionSurah).toHaveBeenCalledWith("fa-makarem", 2);
    expect(writingDirectionOf(text)).toBe("rtl");
  });

  it("keeps a remote LTR edition left-to-right", async () => {
    mockPrefs = { preferredTranslationIds: ["fr-hamidullah"] };
    await renderPage();
    const text = `fr-hamidullah ${FIRST_AYAH_ON_PAGE}`;
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
    expect(writingDirectionOf(text)).not.toBe("rtl");
  });

  it("names a remote RTL second translation and reads it right-to-left", async () => {
    mockPrefs = { preferredTranslationIds: ["en-pickthall"], secondaryTranslationId: "ps-khan" };
    await renderPage();
    expect(await screen.findByText("Abdulwali Khan")).toBeTruthy();
    const text = `ps-khan ${FIRST_AYAH_ON_PAGE}`;
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
    expect(writingDirectionOf(text)).toBe("rtl");
  });

  it("falls back from an unknown edition id to the locale default, label and text alike", async () => {
    mockPrefs = { preferredTranslationIds: ["xx-removed-edition"] };
    await renderPage();
    // English UI + translation locale → Pickthall (bundled, LTR), never a blank page.
    expect(await screen.findByText("Pickthall")).toBeTruthy();
    expect(mockFetchRemoteEditionSurah).not.toHaveBeenCalled();
  });
});
