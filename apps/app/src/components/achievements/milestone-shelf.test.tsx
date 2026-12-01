import type { MilestoneProgress } from "@munib-tracker/shared/achievements";
import { fireEvent, screen } from "@testing-library/react-native";

import { groupMilestones, MilestoneShelf } from "@/components/achievements/milestone-shelf";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

function milestone(
  trackId: "salah" | "streak",
  level: number,
  overrides: Partial<MilestoneProgress> = {},
): MilestoneProgress {
  return {
    id: `${trackId}-${level}`,
    trackId,
    level,
    titleKey: `achievements.milestones.${trackId}.titles.${level - 1}`,
    descriptionKey: `achievements.milestones.${trackId}.description`,
    threshold: level * 10,
    value: level * 10,
    unlocked: true,
    progress: 1,
    ...overrides,
  };
}

const formatCount = (value: number) => `#${value}`;

// Salah titles 0..4: First Step, Steady Start, Daily Worshipper, Faithful Servant, Dedicated.
const SALAH = [1, 2, 3, 4, 5].map((level) => milestone("salah", level));
const STREAK = [milestone("streak", 1)];

async function renderShelf(props: Partial<Parameters<typeof MilestoneShelf>[0]> = {}) {
  return renderWithTheme(
    <MilestoneShelf
      milestones={[...SALAH, ...STREAK]}
      expanded={false}
      formatCount={formatCount}
      {...props}
    />,
  );
}

describe("groupMilestones", () => {
  it("groups by track in shelf order, highest level first", () => {
    const groups = groupMilestones([STREAK[0] as MilestoneProgress, ...SALAH]);
    expect(groups.map((g) => g.trackId)).toEqual(["salah", "streak"]);
    expect(groups[0]?.items.map((m) => m.level)).toEqual([5, 4, 3, 2, 1]);
  });

  it("returns no groups for no milestones", () => {
    expect(groupMilestones([])).toEqual([]);
  });
});

describe("MilestoneShelf", () => {
  const onPlatform = usePlatformSwitch();

  it("shows the three newest badges per track and a +N chip when collapsed", async () => {
    await renderShelf();
    expect(screen.getByText("Salah")).toBeTruthy();
    expect(screen.getByText("#5")).toBeTruthy();
    expect(screen.getByText("Dedicated")).toBeTruthy();
    expect(screen.getByText("Daily Worshipper")).toBeTruthy();
    expect(screen.queryByText("Steady Start")).toBeNull();
    expect(screen.getByText("+#2")).toBeTruthy();
    expect(screen.getByText("Streak")).toBeTruthy();
    expect(screen.getByText("Day One")).toBeTruthy();
  });

  it("shows every badge and no +N chip when expanded", async () => {
    await renderShelf({ expanded: true });
    expect(screen.getByText("First Step")).toBeTruthy();
    expect(screen.queryByText(/^\+#/)).toBeNull();
  });

  it("renders read-only labelled badges without a share handler", async () => {
    await renderShelf({ milestones: STREAK });
    expect(screen.getByLabelText("Day One · Lv 1")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shares a badge on press", async () => {
    const onShare = jest.fn();
    await renderShelf({ milestones: STREAK, onShare });
    await fireEvent.press(screen.getByRole("button", { name: "Share “Day One · Lv 1”" }));
    expect(onShare).toHaveBeenCalledWith(STREAK[0]);
  });

  it("dims a badge that is sharing and ignores presses on it", async () => {
    const onShare = jest.fn();
    await renderShelf({ milestones: STREAK, onShare, isSharing: () => true });
    const button = screen.getByRole("button", { name: "Share “Day One · Lv 1”" });
    await fireEvent.press(button);
    expect(onShare).not.toHaveBeenCalled();
    const chip = screen.getByText("Day One").parent;
    expect(flattenStyle(chip?.props.style).opacity).toBe(0.5);
  });

  it("labels an armed web share as tap-to-share and highlights it", async () => {
    const onShare = jest.fn();
    await renderShelf({
      milestones: STREAK,
      onShare,
      isSharing: () => false,
      isGesturePending: (id) => id === "streak-1",
    });
    const button = screen.getByRole("button", { name: "Tap to share" });
    await fireEvent.press(button);
    expect(onShare).toHaveBeenCalledTimes(1);
    const chip = screen.getByText("Day One").parent;
    expect(flattenStyle(chip?.props.style).opacity).toBeUndefined();
  });

  it("highlights only the armed badge", async () => {
    await renderShelf({
      milestones: [...STREAK, milestone("salah", 1)],
      onShare: jest.fn(),
      isGesturePending: (id) => id === "streak-1",
    });
    const armed = flattenStyle(screen.getByText("Day One").parent?.props.style);
    const idle = flattenStyle(screen.getByText("First Step").parent?.props.style);
    expect(armed.backgroundColor).toBeDefined();
    expect(armed.backgroundColor).not.toBe(idle.backgroundColor);
  });

  it("does not offer sharing on TV even with a share handler", async () => {
    onPlatform({ isTV: true });
    const onShare = jest.fn();
    await renderShelf({ milestones: STREAK, onShare, isGesturePending: () => false });
    expect(screen.queryByRole("button", { name: /Share/ })).toBeNull();
    expect(screen.getByLabelText("Day One · Lv 1")).toBeTruthy();
  });
});
