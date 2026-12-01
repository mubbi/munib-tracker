import { act, renderHook } from "@testing-library/react-native";
import {
  RECITER_OPTIONS,
  readerKeyAction,
  useBookmarkedAyahSet,
  useReaderLayoutOptions,
  useReaderWebKeys,
} from "@/components/quran/reader-shared";
import type { QuranBookmark } from "@/db/repositories/quran-repository";
import { RECITERS } from "@/lib/quran-audio";
import { quranStore } from "@/stores/quran-store";
import {
  MOCK_INTERACTIVE_TARGET,
  pressWebKey,
  resetWebKeyHandlerMock,
  webKeyHandlerState,
} from "@/test-support/mocks/web-key-handler";
import { usePlatformSwitch } from "@/test-support/platform";

jest.mock(
  "@/hooks/use-web-key-handler",
  () => require("@/test-support/mocks/web-key-handler").webKeyHandlerMock,
);

function bookmark(surah: number, ayah: number): QuranBookmark {
  return { id: `${surah}:${ayah}`, surah, ayah, createdAt: "2026-01-01T00:00:00.000Z" };
}

describe("RECITER_OPTIONS", () => {
  it("lists every reciter by folder id and name", () => {
    expect(RECITER_OPTIONS).toEqual(RECITERS.map((r) => ({ id: r.dir, label: r.name })));
  });
});

describe("useReaderLayoutOptions", () => {
  it("translates the page / mushaf / ayah layouts in order", async () => {
    const { result } = await renderHook(() => useReaderLayoutOptions());
    expect(result.current.map((o) => o.id)).toEqual(["page", "mushaf", "ayah"]);
    expect(result.current.every((o) => o.label.length > 0 && !o.label.startsWith("quran."))).toBe(
      true,
    );
  });
});

describe("useBookmarkedAyahSet", () => {
  // The hook is still mounted here (RNTL unmounts after this afterEach).
  afterEach(async () => {
    await act(async () => quranStore.setState({ bookmarks: [] }));
  });

  it("keys every bookmarked ayah as surah:ayah and updates with the store", async () => {
    quranStore.setState({ bookmarks: [bookmark(2, 255), bookmark(18, 10)] });
    const { result } = await renderHook(() => useBookmarkedAyahSet());
    expect([...result.current]).toEqual(["2:255", "18:10"]);

    await act(async () => quranStore.setState({ bookmarks: [bookmark(1, 1)] }));
    expect(result.current.has("1:1")).toBe(true);
    expect(result.current.has("2:255")).toBe(false);
  });
});

describe("readerKeyAction (targets without a DOM role)", () => {
  it("turns on arrows with no target or a target without getAttribute", () => {
    expect(readerKeyAction({ key: "ArrowLeft", shiftKey: false, target: null })).toBe("ArrowLeft");
    expect(readerKeyAction({ key: "ArrowRight", shiftKey: false, target: {} as EventTarget })).toBe(
      "ArrowRight",
    );
  });
});

describe("useReaderWebKeys", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(resetWebKeyHandlerMock);

  async function setup(enabled = true) {
    const handlers = { onArrow: jest.fn(), onSpace: jest.fn() };
    await renderHook(() => useReaderWebKeys(handlers, enabled));
    return handlers;
  }

  it("is enabled on desktop web while no sheet is open", async () => {
    onPlatform({ OS: "web" });
    await setup(true);
    expect(webKeyHandlerState.enabled).toBe(true);
  });

  it("is disabled while a sheet is open", async () => {
    onPlatform({ OS: "web" });
    await setup(false);
    expect(webKeyHandlerState.enabled).toBe(false);
  });

  it("is disabled on native and on TV", async () => {
    onPlatform({ OS: "ios" });
    await setup(true);
    expect(webKeyHandlerState.enabled).toBe(false);

    onPlatform({ OS: "web", isTV: true });
    await setup(true);
    expect(webKeyHandlerState.enabled).toBe(false);
  });

  it("maps arrows and Space to the handlers and leaves other keys", async () => {
    onPlatform({ OS: "web" });
    const handlers = await setup();
    expect(await pressWebKey("ArrowRight")).toBe(true);
    expect(handlers.onArrow).toHaveBeenCalledWith("ArrowRight");
    expect(await pressWebKey(" ")).toBe(true);
    expect(handlers.onSpace).toHaveBeenCalledTimes(1);
    expect(await pressWebKey("Enter")).toBeUndefined();
    expect(await pressWebKey(" ", MOCK_INTERACTIVE_TARGET)).toBeUndefined();
    expect(handlers.onSpace).toHaveBeenCalledTimes(1);
  });
});
