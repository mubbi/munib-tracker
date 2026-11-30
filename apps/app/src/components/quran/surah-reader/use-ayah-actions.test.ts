import { act, renderHook } from "@testing-library/react-native";
import { ayahPractiseHref, useAyahActions } from "@/components/quran/surah-reader/use-ayah-actions";
import i18n from "@/i18n";
import { pronunciationCheckHref } from "@/lib/quran-pronunciation/entry";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const mockPracticeAvailable = jest.fn(() => true);
jest.mock("@/lib/quran-companion/availability", () => ({
  isPracticeAvailable: () => mockPracticeAvailable(),
}));
const mockCheckAvailable = jest.fn(() => true);
jest.mock("@/lib/quran-pronunciation/availability", () => ({
  isPronunciationCheckPlatformAvailable: () => mockCheckAvailable(),
}));
const mockOpenEditor = jest.fn();
jest.mock("@/stores/quran-notes-store", () => ({
  openQuranNoteEditor: (args: unknown) => mockOpenEditor(args),
}));

async function setup() {
  const openTafsir = jest.fn();
  const hook = await renderHook(() =>
    useAyahActions({ surahNumber: 18, surahName: "Al-Kahf", hifzMap: {}, openTafsir }),
  );
  return { ...hook, openTafsir };
}

describe("ayahPractiseHref", () => {
  it("opens a one-ayah reader practice session", () => {
    expect(ayahPractiseHref(2, 5)).toEqual({
      pathname: "/quran/practice/session",
      params: { surah: "2", from: "5", to: "5", source: "reader" },
    });
  });
});

describe("useAyahActions", () => {
  beforeEach(() => {
    resetExpoRouterMock();
    mockOpenEditor.mockClear();
    mockPracticeAvailable.mockReturnValue(true);
    mockCheckAvailable.mockReturnValue(true);
  });

  it("exposes the surah and UI locale on the handlers", async () => {
    const { result } = await setup();
    expect(result.current.handlers.surahNumber).toBe(18);
    expect(result.current.handlers.locale).toBe(i18n.language.split("-")[0]);
  });

  it("falls back to English when i18n has no language", async () => {
    const previous = i18n.language;
    (i18n as { language: string | undefined }).language = undefined;
    try {
      const { result } = await setup();
      expect(result.current.handlers.locale).toBe("en");
    } finally {
      i18n.language = previous;
    }
  });

  it("routes tafsir to the caller's surface", async () => {
    const { result, openTafsir } = await setup();
    result.current.handlers.onTafsir(9);
    expect(openTafsir).toHaveBeenCalledWith(9);
  });

  it("opens the hifz confirmation for the tapped ayah", async () => {
    const { result } = await setup();
    await act(async () => result.current.handlers.onHifz(10));
    expect(result.current.hifz.hifzPending).toEqual({ surah: 18, ayah: 10 });
    expect(result.current.hifz.dialog.visible).toBe(true);
  });

  it("pushes the practice and pronunciation-check routes", async () => {
    const { result } = await setup();
    result.current.handlers.onPractise?.(3);
    expect(mockRouter.push).toHaveBeenCalledWith(ayahPractiseHref(18, 3));
    result.current.handlers.onCheckRecitation?.(4);
    expect(mockRouter.push).toHaveBeenCalledWith(pronunciationCheckHref(18, 4, 4, "reader"));
  });

  it("hides practise and check when practice is unavailable", async () => {
    mockPracticeAvailable.mockReturnValue(false);
    const { result } = await setup();
    expect(result.current.handlers.onPractise).toBeUndefined();
    expect(result.current.handlers.onCheckRecitation).toBeUndefined();
  });

  it("keeps practise but hides check when the platform can't check pronunciation", async () => {
    mockCheckAvailable.mockReturnValue(false);
    const { result } = await setup();
    expect(result.current.handlers.onPractise).toBeDefined();
    expect(result.current.handlers.onCheckRecitation).toBeUndefined();
  });

  it("opens the note and highlight editors", async () => {
    const { result } = await setup();
    result.current.handlers.onNote(5, "n1");
    expect(mockOpenEditor).toHaveBeenCalledWith({ mode: "note", surah: 18, ayah: 5, noteId: "n1" });
    result.current.handlers.onHighlight(6);
    expect(mockOpenEditor).toHaveBeenCalledWith({ mode: "highlight", surah: 18, ayah: 6 });
  });

  it("toggles one expanded ayah at a time and collapses", async () => {
    const { result } = await setup();
    expect(result.current.expandedAyah).toBeNull();
    await act(async () => result.current.toggleExpanded(2));
    expect(result.current.expandedAyah).toBe(2);
    await act(async () => result.current.toggleExpanded(3));
    expect(result.current.expandedAyah).toBe(3);
    await act(async () => result.current.toggleExpanded(3));
    expect(result.current.expandedAyah).toBeNull();
    await act(async () => result.current.toggleExpanded(1));
    await act(async () => result.current.collapse());
    expect(result.current.expandedAyah).toBeNull();
  });
});
