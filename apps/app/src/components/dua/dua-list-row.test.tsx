import type { DuaItem } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import { StyleSheet } from "react-native";

import { TvLayout } from "@/constants/tv-layout";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { DuaListRow } from "./dua-list-row";

const ITEM: DuaItem = {
  id: "sleep/1",
  categoryId: "sleep",
  title: "Before sleeping #1",
  arabic: "بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا",
  translation: "In Your name, O Allah, I die and I live.",
};
const MEANING = "In Your name, O Allah, I die and I live.";

type RowProps = ComponentProps<typeof DuaListRow>;

async function renderRow(props: Partial<RowProps> = {}) {
  const onOpen = jest.fn();
  await renderWithTheme(
    <DuaListRow item={ITEM} translation={MEANING} onOpen={onOpen} {...props} />,
  );
  return { onOpen };
}

const rowStyle = (label: RegExp) =>
  StyleSheet.flatten(screen.getByRole("button", { name: label }).props.style) as Record<
    string,
    unknown
  >;

describe("DuaListRow", () => {
  it("shows the heading and meaning and opens the dua", async () => {
    const { onOpen } = await renderRow();
    expect(screen.getByText("Before sleeping")).toBeTruthy();
    expect(screen.getByText(MEANING)).toBeTruthy();
    expect(screen.queryByText(ITEM.arabic, { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: `Before sleeping ${MEANING}` }));
    expect(onOpen).toHaveBeenCalledWith("sleep/1");
  });

  it("shows the Arabic opening instead of the heading for a passage row with its index", async () => {
    await renderRow({ variant: "passage", index: 3, meta: "Sleep" });
    expect(screen.getByText(ITEM.arabic, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText("Before sleeping")).toBeNull();
    expect(screen.getByText("Sleep")).toBeTruthy();
    expect(screen.getByRole("button", { name: `3. Before sleeping ${MEANING}` })).toBeTruthy();
  });

  it("has no Save bookmark without a toggle handler", async () => {
    await renderRow();
    expect(screen.queryByLabelText("Save dua")).toBeNull();
    expect(screen.queryByLabelText("Remove from saved")).toBeNull();
  });

  it("saves an unsaved dua", async () => {
    const onToggleFavorite = jest.fn();
    await renderRow({ isFavorite: false, onToggleFavorite });
    const save = screen.getByLabelText("Save dua");
    expect(save.props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(save);
    expect(onToggleFavorite).toHaveBeenCalledWith("sleep/1");
  });

  it("offers to remove a saved dua", async () => {
    await renderRow({ isFavorite: true, onToggleFavorite: jest.fn() });
    expect(screen.getByLabelText("Remove from saved").props.accessibilityState).toMatchObject({
      selected: true,
    });
  });

  it("treats a missing favourite flag as not saved", async () => {
    await renderRow({ onToggleFavorite: jest.fn() });
    expect(screen.getByLabelText("Save dua").props.accessibilityState).toMatchObject({
      selected: false,
    });
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("gives the row a focus-sized target and keeps preferred focus", async () => {
      await renderRow({ variant: "passage", preferredFocus: true, onToggleFavorite: jest.fn() });
      const row = screen.getByRole("button", { name: `Before sleeping ${MEANING}` });
      expect(row.props.hasTVPreferredFocus).toBe(true);
      expect(rowStyle(/^Before sleeping/).minHeight).toBe(TvLayout.minFocusTarget);
      expect(screen.getByLabelText("Save dua")).toBeTruthy();
    });

    it("does not ask for preferred focus unless told to", async () => {
      await renderRow();
      expect(
        screen.getByRole("button", { name: `Before sleeping ${MEANING}` }).props
          .hasTVPreferredFocus,
      ).toBeUndefined();
    });
  });
});
