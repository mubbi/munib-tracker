import { fireEvent, screen } from "@testing-library/react-native";

import { ZikrRow } from "@/components/zikr/zikr-row";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

type Props = Parameters<typeof ZikrRow>[0];

async function renderRow(overrides: Partial<Props> = {}) {
  const onPress = jest.fn();
  await renderWithTheme(<ZikrRow item={buildZikrItem()} onPress={onPress} {...overrides} />);
  return onPress;
}

describe("ZikrRow", () => {
  it("includes remaining recitations in the accessibility label and opens the zikr", async () => {
    const onPress = await renderRow({ index: 1, progressLabel: "1/3" });
    await fireEvent.press(screen.getByLabelText("1. Bismillah, 1/3"));
    expect(onPress).toHaveBeenCalledWith("morning-bismillah");
    expect(screen.getByText("1/3")).toBeTruthy();
  });

  it("announces Done when today's target is met", async () => {
    await renderRow({ index: 2, completed: true });
    expect(screen.getByLabelText("2. Bismillah, Done")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
  });

  it("shows the target count and category without progress", async () => {
    await renderRow({ categoryLabel: "Morning" });
    expect(screen.getByLabelText("Bismillah, Repeat ×3")).toBeTruthy();
    expect(screen.getByText("×3")).toBeTruthy();
    expect(screen.getByText("Morning")).toBeTruthy();
  });

  it("treats a missing target as a single recitation", async () => {
    await renderRow({ item: buildZikrItem({ targetCount: 0, transliteration: "" }) });
    expect(screen.queryByText("×3")).toBeNull();
    expect(screen.getByText("Once")).toBeTruthy();
  });

  it.each([
    [false, "Save"],
    [true, "Remove from saved"],
  ])("toggles favorite (isFavorite=%s)", async (isFavorite, label) => {
    const onToggleFavorite = jest.fn();
    await renderRow({ isFavorite, onToggleFavorite });
    await fireEvent.press(screen.getByLabelText(label));
    expect(onToggleFavorite).toHaveBeenCalledWith("morning-bismillah");
  });

  it("opens the detail from the info icon while the row itself opens the session", async () => {
    const onInfo = jest.fn();
    const onPress = await renderRow({ onInfo });
    await fireEvent.press(screen.getByLabelText("Zikr details: Bismillah"));
    expect(onInfo).toHaveBeenCalledWith("morning-bismillah");
    expect(onPress).not.toHaveBeenCalled();
  });

  it("offers Play only when given and keeps it a sibling of the row (no nested buttons)", async () => {
    const onPlay = jest.fn();
    const onPress = await renderRow({ onPlay });
    await fireEvent.press(screen.getByLabelText("Play recitation: Bismillah"));
    expect(onPlay).toHaveBeenCalledWith("morning-bismillah");
    expect(onPress).not.toHaveBeenCalled();
  });

  it("shows Pause while the row's recitation plays", async () => {
    await renderRow({ onPlay: jest.fn(), playing: true });
    expect(screen.getByLabelText("Pause recitation: Bismillah")).toBeTruthy();
  });

  it("puts Done at the trailing edge instead of the badge row", async () => {
    await renderRow({ completed: true });
    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.queryByText("×3")).toBeNull();
  });

  it("badges an optional zikr until it is done", async () => {
    await renderRow({ optional: true });
    expect(screen.getByLabelText("Bismillah, Repeat ×3, Optional")).toBeTruthy();
    expect(screen.getByText("Optional")).toBeTruthy();
  });

  it("drops the Optional badge once an optional zikr is done", async () => {
    await renderRow({ optional: true, completed: true });
    expect(screen.getByLabelText("Bismillah, Done, Optional")).toBeTruthy();
    expect(screen.queryByText("Optional")).toBeNull();
  });

  it("shows no badge row without a target or any meta", async () => {
    await renderRow({ target: 0 });
    expect(screen.queryByText("Once")).toBeNull();
    expect(screen.queryByText(/×/)).toBeNull();
  });

  it.each([
    ["an optional badge", { optional: true }, "Optional"],
    ["a category", { categoryLabel: "Evening" }, "Evening"],
  ])("keeps the badge row for %s even without a target", async (_what, extra, text) => {
    await renderRow({ target: 0, ...extra });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText("Once")).toBeNull();
  });

  it("keeps room for trailing actions without a target", async () => {
    const onPlay = jest.fn();
    await renderRow({ target: 0, onPlay });
    await fireEvent.press(screen.getByLabelText("Play recitation: Bismillah"));
    expect(onPlay).toHaveBeenCalledWith("morning-bismillah");
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("puts details and play beside the row", async () => {
      const onInfo = jest.fn();
      const onPlay = jest.fn();
      await renderRow({ onInfo, onPlay });
      await fireEvent.press(screen.getByLabelText("Zikr details: Bismillah"));
      await fireEvent.press(screen.getByLabelText("Play recitation: Bismillah"));
      expect(onInfo).toHaveBeenCalledWith("morning-bismillah");
      expect(onPlay).toHaveBeenCalledWith("morning-bismillah");
    });

    it("puts the favorite beside the row", async () => {
      const onToggleFavorite = jest.fn();
      await renderRow({ onToggleFavorite, preferredFocus: true });
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(onToggleFavorite).toHaveBeenCalled();
    });
  });
});
