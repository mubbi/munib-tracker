import { act, screen } from "@testing-library/react-native";

import i18n from "@/i18n";
import { initialListenerState, listenerReducer } from "@/lib/quran-companion/model/download-job";
import { DEFAULT_COMPANION_PREFS } from "@/lib/quran-companion/prefs";
import { quranCompanionPrefsStore } from "@/stores/quran-companion-prefs-store";
import { quranListenerStore } from "@/stores/quran-listener-store";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

/**
 * `/quran/practice/session` opens a session only once the on-device listener is
 * usable; until then the route shows the download gate (never the session, its
 * mic state or a blank screen).
 */

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
const mockUsePracticeSession = jest.fn();
jest.mock("@/hooks/use-practice-session", () => ({
  ...jest.requireActual("@/hooks/use-practice-session"),
  usePracticeSession: (...args: unknown[]) => mockUsePracticeSession(...args),
}));
jest.mock("@/hooks/use-quran", () => ({ useSurahTajweed: () => ({ data: undefined }) }));

const t = (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars);
const initialListener = quranListenerStore.getState();
const engine = DEFAULT_COMPANION_PREFS.engineChoice;

async function openWithListener(listener: ReturnType<typeof initialListenerState>) {
  await act(async () => {
    quranCompanionPrefsStore.setState({ prefs: { ...DEFAULT_COMPANION_PREFS }, isReady: true });
    quranListenerStore.setState({ listener, isReady: true });
  });
  const { default: PracticeSessionRoute } = await import("@/app/quran/practice/session");
  await renderWithTheme(<PracticeSessionRoute />);
}

beforeEach(() => {
  resetExpoRouterMock();
  mockUsePracticeSession.mockReset();
  setMockSearchParams({ surah: "112", from: "1", to: "1", mode: "follow" });
});

afterEach(() => {
  quranListenerStore.setState({
    listener: initialListener.listener,
    isReady: initialListener.isReady,
    bytesOnDisk: initialListener.bytesOnDisk,
  });
});

describe("Practice session listener gate", () => {
  it("shows the download gate, not a session, while the listener is not downloaded", async () => {
    await openWithListener(
      listenerReducer(initialListenerState(engine), {
        type: "loaded",
        manifest: null,
        present: false,
        engine,
      }),
    );
    expect(await screen.findByText(t("quranCompanion.gate.title"))).toBeTruthy();
    expect(screen.queryByText(t("quranCompanion.session.micOff"))).toBeNull();
    expect(mockUsePracticeSession).not.toHaveBeenCalled();
  });

  it("offers the reader instead when this device cannot run the listener", async () => {
    await openWithListener(listenerReducer(initialListenerState(engine), { type: "unsupported" }));
    expect(await screen.findByText(t("quranCompanion.gate.unsupportedTitle"))).toBeTruthy();
    expect(screen.getByText(t("quranCompanion.gate.openReader"))).toBeTruthy();
    expect(mockUsePracticeSession).not.toHaveBeenCalled();
  });
});
