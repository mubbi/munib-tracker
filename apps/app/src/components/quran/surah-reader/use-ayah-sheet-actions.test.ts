import { renderHook } from "@testing-library/react-native";
import type { AyahActionHandlers } from "@/components/quran/ayah-inline-actions";
import { useAyahSheetActions } from "@/components/quran/surah-reader/use-ayah-sheet-actions";

const mockRunAfterSheetDismiss = jest.fn((action: () => void) => action());
jest.mock("@/lib/platform/run-after-sheet-dismiss", () => ({
  runAfterSheetDismiss: (action: () => void) => mockRunAfterSheetDismiss(action),
}));

function buildHandlers(overrides: Partial<AyahActionHandlers> = {}): AyahActionHandlers {
  return {
    surahNumber: 2,
    locale: "en",
    onTafsir: jest.fn(),
    onHifz: jest.fn(),
    onPractise: jest.fn(),
    onCheckRecitation: jest.fn(),
    onNote: jest.fn(),
    onHighlight: jest.fn(),
    ...overrides,
  };
}

async function setup(handlers: AyahActionHandlers) {
  const closeSheet = jest.fn();
  const { result } = await renderHook(() => useAyahSheetActions({ handlers, closeSheet }));
  return { actions: result.current, closeSheet };
}

describe("useAyahSheetActions", () => {
  beforeEach(() => mockRunAfterSheetDismiss.mockClear());

  it.each(["onHifz", "onTafsir", "onHighlight"] as const)(
    "%s closes the sheet and opens the next surface after the dismiss",
    async (key) => {
      const handlers = buildHandlers();
      const { actions, closeSheet } = await setup(handlers);
      actions[key](7);
      expect(closeSheet).toHaveBeenCalledTimes(1);
      expect(mockRunAfterSheetDismiss).toHaveBeenCalledTimes(1);
      expect(handlers[key]).toHaveBeenCalledWith(7);
    },
  );

  it("onNote forwards the note id after the dismiss", async () => {
    const handlers = buildHandlers();
    const { actions, closeSheet } = await setup(handlers);
    actions.onNote(4, "note-1");
    expect(closeSheet).toHaveBeenCalledTimes(1);
    expect(mockRunAfterSheetDismiss).toHaveBeenCalledTimes(1);
    expect(handlers.onNote).toHaveBeenCalledWith(4, "note-1");
  });

  it.each(["onPractise", "onCheckRecitation"] as const)(
    "%s closes the sheet and navigates immediately",
    async (key) => {
      const handlers = buildHandlers();
      const { actions, closeSheet } = await setup(handlers);
      actions[key]?.(3);
      expect(closeSheet).toHaveBeenCalledTimes(1);
      expect(mockRunAfterSheetDismiss).not.toHaveBeenCalled();
      expect(handlers[key]).toHaveBeenCalledWith(3);
    },
  );

  it("leaves practise / check-recitation undefined when unavailable", async () => {
    const { actions } = await setup(
      buildHandlers({ onPractise: undefined, onCheckRecitation: undefined }),
    );
    expect(actions.onPractise).toBeUndefined();
    expect(actions.onCheckRecitation).toBeUndefined();
  });
});
