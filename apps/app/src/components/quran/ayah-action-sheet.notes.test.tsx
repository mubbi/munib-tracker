import type { AyahNote } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { AyahActionSheet } from "@/components/quran/ayah-action-sheet";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

const mockNotes = jest.fn<AyahNote[] | undefined, [number, number]>(() => undefined);
jest.mock("@/stores/quran-notes-store", () => ({
  useNotesForAyah: (surah: number, ayah: number) => mockNotes(surah, ayah),
}));

type Props = Parameters<typeof AyahActionSheet>[0];

function buildNote(overrides: Partial<AyahNote> = {}): AyahNote {
  return {
    id: "n1",
    surah: 2,
    ayah: 255,
    body: "First reflection",
    tags: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

async function renderSheet(overrides: Partial<Props> = {}) {
  const props: Props = {
    visible: true,
    surah: 2,
    ayah: 255,
    isBookmarked: false,
    isPlaying: false,
    onPlay: jest.fn(),
    onBookmark: jest.fn(),
    onShare: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<AyahActionSheet {...props} />);
  return props;
}

const NOTE_BUTTON = "Write a note on ayah 2:255";
const HIGHLIGHT_BUTTON = "Highlight ayah 2:255";
const selected = (label: string) =>
  screen.getByLabelText(label).props.accessibilityState?.selected === true;

describe("AyahActionSheet notes and annotations", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => mockNotes.mockReset());

  it("shows only the Arabic when no translation is given", async () => {
    await renderSheet({ arabic: "ٱللَّهُ" });
    expect(screen.getByText("ٱللَّهُ")).toBeTruthy();
    expect(mockNotes).toHaveBeenCalledWith(2, 255);
  });

  it("offers an unselected note button and opens a new note when the ayah has none", async () => {
    const onNote = jest.fn();
    await renderSheet({ onNote });
    expect(selected(NOTE_BUTTON)).toBe(false);
    await fireEvent.press(screen.getByLabelText(NOTE_BUTTON));
    expect(onNote).toHaveBeenCalledWith();
  });

  it("lists up to two written notes, opens one, and counts the rest", async () => {
    mockNotes.mockReturnValue([
      buildNote({ id: "a", body: "First reflection" }),
      buildNote({ id: "b", body: "", tags: ["dua"] }),
      buildNote({ id: "c", body: "Third" }),
      buildNote({ id: "d", body: "Fourth" }),
      // Colour-only annotations aren't "written" notes.
      buildNote({ id: "e", body: "  ", tags: [], color: "gold" }),
    ]);
    const onNote = jest.fn();
    await renderSheet({ onNote });
    expect(screen.getByTestId("my-note-a")).toBeTruthy();
    expect(screen.getByTestId("my-note-b")).toBeTruthy();
    expect(screen.queryByTestId("my-note-c")).toBeNull();
    expect(screen.getByText("+2 more notes")).toBeTruthy();
    expect(selected(NOTE_BUTTON)).toBe(true);

    await fireEvent.press(screen.getAllByLabelText("Open my note on 2:255")[0]);
    expect(onNote).toHaveBeenCalledWith("a");
  });

  it("shows notes read-only without a note handler", async () => {
    mockNotes.mockReturnValue([buildNote({ id: "a" })]);
    await renderSheet();
    expect(screen.getByTestId("my-note-a")).toBeTruthy();
    expect(screen.getByText("First reflection").props.numberOfLines).toBe(4);
    expect(screen.queryByLabelText("Open my note on 2:255")).toBeNull();
    expect(screen.queryByLabelText(NOTE_BUTTON)).toBeNull();
    expect(screen.queryByText(/more note/)).toBeNull();
  });

  it("shows the full read-only note on TV", async () => {
    onPlatform({ isTV: true });
    mockNotes.mockReturnValue([buildNote({ id: "a" })]);
    await renderSheet();
    expect(screen.getByText("First reflection").props.numberOfLines).toBeUndefined();
  });

  it("marks the highlight button selected when the ayah is highlighted", async () => {
    mockNotes.mockReturnValue([buildNote({ id: "e", body: "", color: "blue" })]);
    const onHighlight = jest.fn();
    await renderSheet({ onHighlight });
    expect(selected(HIGHLIGHT_BUTTON)).toBe(true);
    await fireEvent.press(screen.getByLabelText(HIGHLIGHT_BUTTON));
    expect(onHighlight).toHaveBeenCalledTimes(1);
  });

  it("leaves the highlight button unselected without a highlight", async () => {
    mockNotes.mockReturnValue([buildNote({ id: "a" })]);
    await renderSheet({ onHighlight: jest.fn() });
    expect(selected(HIGHLIGHT_BUTTON)).toBe(false);
  });

  it("opens the pronunciation check", async () => {
    const onCheckRecitation = jest.fn();
    await renderSheet({ onCheckRecitation });
    await fireEvent.press(screen.getByLabelText("Check my recitation of ayah 255"));
    expect(onCheckRecitation).toHaveBeenCalledTimes(1);
  });
});
