import { fireEvent, renderHook, screen } from "@testing-library/react-native";
import {
  QURAN_REVISION_HOME_MODULE,
  QuranRevisionHomeCard,
  useQuranRevisionHomeDue,
} from "@/components/quran-revision-home-card";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const mockEnsureHifz = jest.fn();
jest.mock("@/stores/hifz-store", () => ({ useEnsureHifzLoaded: () => mockEnsureHifz() }));
const mockEnsurePrefs = jest.fn();
jest.mock("@/stores/quran-companion-prefs-store", () => ({
  useEnsureCompanionPrefsLoaded: () => mockEnsurePrefs(),
}));
const mockEnsureMemo = jest.fn();
const mockDueQueue = jest.fn<unknown[], []>(() => []);
jest.mock("@/stores/quran-memorization-store", () => ({
  useEnsureMemorizationLoaded: () => mockEnsureMemo(),
  useDueQueue: () => mockDueQueue(),
}));

describe("useQuranRevisionHomeDue", () => {
  const onPlatform = usePlatformSwitch();
  beforeEach(() => mockDueQueue.mockReturnValue([{}, {}, {}]));

  it("loads the stores and returns the due count", async () => {
    const { result } = await renderHook(() => useQuranRevisionHomeDue(new Set()));
    expect(result.current).toBe(3);
    expect(mockEnsureHifz).toHaveBeenCalled();
    expect(mockEnsurePrefs).toHaveBeenCalled();
    expect(mockEnsureMemo).toHaveBeenCalled();
  });

  it("returns 0 when the card is hidden from home", async () => {
    const { result } = await renderHook(() =>
      useQuranRevisionHomeDue(new Set([QURAN_REVISION_HOME_MODULE])),
    );
    expect(result.current).toBe(0);
  });

  it("returns 0 on TV where practice is unavailable", async () => {
    onPlatform({ isTV: true });
    const { result } = await renderHook(() => useQuranRevisionHomeDue(new Set()));
    expect(result.current).toBe(0);
  });
});

describe("QuranRevisionHomeCard", () => {
  beforeEach(resetExpoRouterMock);

  it("renders nothing when nothing is due", async () => {
    await renderWithTheme(<QuranRevisionHomeCard due={0} />);
    expect(screen.queryByText("Qur'an revision")).toBeNull();
  });

  it("shows the due count and opens the revision sitting", async () => {
    await renderWithTheme(<QuranRevisionHomeCard due={2} />);
    expect(screen.getByText("Qur'an revision")).toBeTruthy();
    expect(screen.getByText("2 ayahs to revise")).toBeTruthy();
    await fireEvent.press(screen.getByText("Start revision"));
    expect(mockRouter.push).toHaveBeenCalledWith("/quran/revision");
  });

  it("uses the singular for one ayah", async () => {
    await renderWithTheme(<QuranRevisionHomeCard due={1} />);
    expect(screen.getByText("1 ayah to revise")).toBeTruthy();
  });
});
