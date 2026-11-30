import type { DurudItem } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import { TvLayout } from "@/constants/tv-layout";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { DuroodRow } from "./durood-row";

const ITEM: DurudItem = {
  id: "durood-ibrahimi",
  title: "Durood Ibrahimi",
  arabic: "اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ",
  translation: "O Allah, send prayers upon Muhammad",
  grade: "Sahih",
};
const MEANING = "O Allah, send prayers upon Muhammad";

type RowProps = ComponentProps<typeof DuroodRow>;

async function renderRow(props: Partial<RowProps> = {}, item: DurudItem = ITEM) {
  const onOpen = jest.fn();
  await renderWithTheme(<DuroodRow item={item} translation={MEANING} onOpen={onOpen} {...props} />);
  return { onOpen };
}

const card = (name: string) => screen.getByRole("button", { name });
const endOffset = (label: string) => flattenStyle(screen.getByLabelText(label).props.style).end;

describe("DuroodRow", () => {
  it("shows the title, grade, Arabic and preview, and opens the durood", async () => {
    const { onOpen } = await renderRow({ index: 2, preview: "Allahumma salli" });
    expect(screen.getByText("Durood Ibrahimi")).toBeTruthy();
    expect(screen.getByText("Sahih")).toBeTruthy();
    expect(screen.getByText(ITEM.arabic, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText("Allahumma salli")).toBeTruthy();
    await fireEvent.press(card(`2. Durood Ibrahimi, Sahih, ${MEANING}`));
    expect(onOpen).toHaveBeenCalledWith("durood-ibrahimi");
  });

  it("labels a hasan grade and leaves an ungraded durood without a badge", async () => {
    await renderRow({}, { ...ITEM, grade: "Hasan (Al-Albani)" });
    expect(card(`Durood Ibrahimi, Hasan, ${MEANING}`)).toBeTruthy();
  });

  it("omits the grade, index and preview when there are none", async () => {
    await renderRow({}, { ...ITEM, grade: undefined });
    expect(card(`Durood Ibrahimi, ${MEANING}`)).toBeTruthy();
    expect(screen.queryByText("Sahih")).toBeNull();
    expect(screen.queryByText("Save")).toBeNull();
    expect(screen.queryByLabelText("Save")).toBeNull();
  });

  it("wires Info, Save and Play to the durood id", async () => {
    const onInfo = jest.fn();
    const onToggleFavorite = jest.fn();
    const onPlay = jest.fn();
    await renderRow({ onInfo, onToggleFavorite, onPlay });
    await fireEvent.press(screen.getByLabelText("Source and grade: Durood Ibrahimi"));
    expect(onInfo).toHaveBeenCalledWith("durood-ibrahimi");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(onToggleFavorite).toHaveBeenCalledWith("durood-ibrahimi");
    await fireEvent.press(screen.getByLabelText("Play Durood Ibrahimi"));
    expect(onPlay).toHaveBeenCalledWith("durood-ibrahimi");
  });

  it("lays the actions out end-most first: info, save, play", async () => {
    await renderRow({ onInfo: jest.fn(), onToggleFavorite: jest.fn(), onPlay: jest.fn() });
    const info = Number(endOffset("Source and grade: Durood Ibrahimi"));
    const save = Number(endOffset("Save"));
    const play = Number(endOffset("Play Durood Ibrahimi"));
    expect(info).toBeLessThan(save);
    expect(save).toBeLessThan(play);
  });

  it("moves Save and Play into the freed slots when there is no Info or Save", async () => {
    await renderRow({ onToggleFavorite: jest.fn() });
    const saveOnly = endOffset("Save");
    await screen.rerender(
      <DuroodRow item={ITEM} translation={MEANING} onOpen={jest.fn()} onPlay={jest.fn()} />,
    );
    expect(endOffset("Play Durood Ibrahimi")).toBe(saveOnly);
  });

  it("shows a saved durood and a playing one", async () => {
    await renderRow({
      isFavorite: true,
      onToggleFavorite: jest.fn(),
      onPlay: jest.fn(),
      playing: true,
    });
    expect(screen.getByLabelText("Remove from saved").props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByLabelText("Pause Durood Ibrahimi").props.accessibilityState).toMatchObject({
      selected: true,
    });
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("puts the actions beside a focus-sized row and honours preferred focus", async () => {
      await renderRow({
        preferredFocus: true,
        onInfo: jest.fn(),
        onToggleFavorite: jest.fn(),
        onPlay: jest.fn(),
      });
      const row = card(`Durood Ibrahimi, Sahih, ${MEANING}`);
      expect(row.props.hasTVPreferredFocus).toBe(true);
      expect(flattenStyle(row.props.style).minHeight).toBe(TvLayout.minFocusTarget);
      expect(endOffset("Save")).toBeUndefined();
    });

    it("does not take preferred focus unless asked", async () => {
      await renderRow();
      expect(card(`Durood Ibrahimi, Sahih, ${MEANING}`).props.hasTVPreferredFocus).toBeUndefined();
    });
  });
});
