import { render } from "@testing-library/react-native";
import { AyahActionSheet } from "@/components/quran/ayah-action-sheet";
import { AyahMoreActions } from "@/components/quran/surah-reader/ayah-more-actions";
import { buildAyah } from "@/test-support/fixtures/quran";
import { lastProps } from "@/test-support/mock-calls";

jest.mock("@/components/quran/ayah-action-sheet", () => ({ AyahActionSheet: jest.fn(() => null) }));

type Props = Parameters<typeof AyahMoreActions>[0];

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    ayah: buildAyah({ surah: 2, ayah: 5, arabic: "أُولَٰئِكَ", juz: 1 }),
    surahNumber: 2,
    surahName: "البقرة",
    surahNameEnglish: "Al-Baqarah",
    locale: "en",
    translation: { "5": "Those are upon guidance" },
    isBookmarked: false,
    isPlaying: false,
    onClose: jest.fn(),
    onPlay: jest.fn(),
    onBookmark: jest.fn(),
    onHifz: jest.fn(),
    onTafsir: jest.fn(),
    ...overrides,
  };
  await render(<AyahMoreActions {...props} />);
  return { props, sheet: lastProps(jest.mocked(AyahActionSheet)) };
}

describe("AyahMoreActions", () => {
  beforeEach(() => jest.mocked(AyahActionSheet).mockClear());

  it("opens the sheet for the ayah with a content-report reference", async () => {
    const { sheet } = await setup();
    expect(sheet.visible).toBe(true);
    expect(sheet.ayah).toBe(5);
    expect(sheet.juz).toBe(1);
    expect(sheet.reportRef).toEqual({
      kind: "quran_ayah",
      contentId: "5",
      parentId: "2",
      route: "/quran/2?ayah=5",
      locale: "en",
      snapshot: { arabic: "أُولَٰئِكَ", translation: "Those are upon guidance", reference: "2:5" },
    });
  });

  it("snapshots an empty translation when the ayah has none", async () => {
    const { sheet } = await setup({ translation: {} });
    expect(sheet.reportRef?.snapshot?.translation).toBe("");
  });

  it("stays hidden on ayah 1 with no report ref when no ayah is selected", async () => {
    const { sheet, props } = await setup({ ayah: undefined });
    expect(sheet.visible).toBe(false);
    expect(sheet.ayah).toBe(1);
    expect(sheet.juz).toBeUndefined();
    expect(sheet.reportRef).toBeUndefined();
    sheet.onShare();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("binds the core actions to the selected ayah", async () => {
    const { sheet, props } = await setup();
    sheet.onBookmark();
    sheet.onHifz();
    sheet.onTafsir();
    sheet.onPlay();
    expect(props.onBookmark).toHaveBeenCalledWith(5);
    expect(props.onHifz).toHaveBeenCalledWith(5);
    expect(props.onTafsir).toHaveBeenCalledWith(5);
    expect(props.onPlay).toHaveBeenCalledTimes(1);
  });

  it("shares the ayah when sharing is available", async () => {
    const onShare = jest.fn();
    const { sheet, props } = await setup({ onShare });
    sheet.onShare();
    expect(onShare).toHaveBeenCalledWith(props.ayah);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("closes instead of sharing on TV (no share handler)", async () => {
    const { sheet, props } = await setup();
    sheet.onShare();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves the optional actions undefined when not provided", async () => {
    const { sheet } = await setup();
    expect(sheet.onPractise).toBeUndefined();
    expect(sheet.onCheckRecitation).toBeUndefined();
    expect(sheet.onNote).toBeUndefined();
    expect(sheet.onHighlight).toBeUndefined();
  });

  it("binds the optional actions to the selected ayah", async () => {
    const onPractise = jest.fn();
    const onCheckRecitation = jest.fn();
    const onNote = jest.fn();
    const onHighlight = jest.fn();
    const { sheet } = await setup({ onPractise, onCheckRecitation, onNote, onHighlight });
    sheet.onPractise?.();
    sheet.onCheckRecitation?.();
    sheet.onNote?.("note-9");
    sheet.onHighlight?.();
    expect(onPractise).toHaveBeenCalledWith(5);
    expect(onCheckRecitation).toHaveBeenCalledWith(5);
    expect(onNote).toHaveBeenCalledWith(5, "note-9");
    expect(onHighlight).toHaveBeenCalledWith(5);
  });
});
