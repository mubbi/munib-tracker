import type { MilestoneProgress } from "@munib-tracker/shared/achievements";
import { screen } from "@testing-library/react-native";

import { TrackCard } from "@/components/achievements/track-card";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

const HIDDEN = { includeHiddenElements: true } as const;

function salahGoal(overrides: Partial<MilestoneProgress> = {}): MilestoneProgress {
  return {
    id: "salah-3",
    trackId: "salah",
    level: 3,
    titleKey: "achievements.milestones.salah.titles.2",
    descriptionKey: "achievements.milestones.salah.description",
    descriptionParams: { count: 50 },
    threshold: 50,
    value: 20,
    unlocked: false,
    progress: 0.4,
    ...overrides,
  };
}

function qazaGoal(overrides: Partial<MilestoneProgress> = {}): MilestoneProgress {
  return {
    id: "qaza-debt",
    trackId: "qaza",
    level: 1,
    titleKey: "achievements.debt.qaza.activeTitle",
    descriptionKey: "achievements.debt.qaza.activeDescription",
    descriptionParams: { count: 10 },
    threshold: 10,
    value: 4,
    unlocked: false,
    progress: 0.4,
    ...overrides,
  };
}

const formatCount = (value: number) => `#${value}`;

async function renderCard(props: Partial<Parameters<typeof TrackCard>[0]> = {}) {
  return renderWithTheme(<TrackCard goal={salahGoal()} formatCount={formatCount} {...props} />);
}

/** Flattened styles of the drawn level pips (10×10 dots inside the hidden pip row). */
function pipStyles() {
  const row = screen.container.queryAll((node) => node.props.importantForAccessibility === "no");
  const pips = row.flatMap((r) =>
    r.children.filter((c) => typeof c !== "string" && flattenStyle(c.props.style).width === 10),
  );
  return pips.map((p) => flattenStyle(typeof p === "string" ? undefined : p.props.style));
}

describe("TrackCard", () => {
  it("shows the earned title, level and next-up copy for a regular track", async () => {
    await renderCard({
      current: salahGoal({ titleKey: "achievements.milestones.salah.titles.1", level: 2 }),
    });
    expect(screen.getByText("Salah")).toBeTruthy();
    expect(screen.getByText("Steady Start")).toBeTruthy();
    expect(screen.getByText("Lv 2")).toBeTruthy();
    expect(screen.getByText("Next: Daily Worshipper")).toBeTruthy();
    expect(screen.getByText("Complete 50 obligatory prayers")).toBeTruthy();
    expect(screen.getByText("#20 / #50")).toBeTruthy();
    expect(screen.getByText("#30 to go")).toBeTruthy();
    expect(screen.queryByText("Closest")).toBeNull();
  });

  it("falls back to 'Not started yet' with no earned milestone", async () => {
    await renderCard({ goal: salahGoal({ level: 1 }) });
    expect(screen.getByText("Not started yet")).toBeTruthy();
    expect(screen.getByText("Lv 0")).toBeTruthy();
  });

  it("draws one filled pip per earned level plus an outlined next pip", async () => {
    await renderCard();
    const pips = pipStyles();
    expect(pips).toHaveLength(3);
    expect(pips.filter((p) => p.backgroundColor != null)).toHaveLength(2);
    expect(pips[2]?.borderWidth).toBeGreaterThan(0);
  });

  it("renders the note and the closest badge when given", async () => {
    await renderCard({ note: "Best streak: 9", closest: true });
    expect(screen.getByText("Best streak: 9")).toBeTruthy();
    expect(screen.getByText("Closest")).toBeTruthy();
  });

  it("collapses pips beyond twelve into a +N overflow", async () => {
    await renderCard({ goal: salahGoal({ level: 20 }) });
    expect(pipStyles()).toHaveLength(12);
    expect(screen.getByText("+#8", HIDDEN)).toBeTruthy();
  });

  it("uses a finite ladder for pips and level, and shows completion when unlocked", async () => {
    await renderCard({
      goal: salahGoal({ unlocked: true, value: 60, progress: 0.9 }),
      ladder: { earned: 4, total: 5 },
    });
    expect(screen.getByText("Lv 4")).toBeTruthy();
    expect(pipStyles()).toHaveLength(5);
    expect(screen.getByText("Every milestone on this track is earned")).toBeTruthy();
    expect(screen.queryByText("Complete 50 obligatory prayers")).toBeNull();
    expect(screen.queryByText(/to go$/)).toBeNull();
    expect(screen.getByLabelText("Salah", HIDDEN).props.accessibilityValue).toEqual(
      expect.objectContaining({ now: 100 }),
    );
  });

  it("shows a debt track with its goal title, description and no level or pips", async () => {
    await renderCard({ goal: qazaGoal({ unlocked: true }) });
    expect(screen.getByText("Qaza")).toBeTruthy();
    expect(screen.getByText("Make Up Your Qaza")).toBeTruthy();
    expect(screen.getByText("Make up 10 Qaza prayers")).toBeTruthy();
    expect(screen.queryByText(/^Lv /)).toBeNull();
    expect(pipStyles()).toHaveLength(0);
    // A debt goal never counts as "complete" — the tally stays visible.
    expect(screen.getByText("#4 / #10")).toBeTruthy();
    expect(screen.getByText("#6 to go")).toBeTruthy();
  });

  it("prefers the earned title on a debt track and clamps the remaining count at zero", async () => {
    await renderCard({
      goal: qazaGoal({ trackId: "roza", value: 12 }),
      current: qazaGoal({ titleKey: "achievements.debt.roza.clearedTitle" }),
    });
    expect(screen.getByText("Fasting")).toBeTruthy();
    expect(screen.getByText("Fasts Made Up")).toBeTruthy();
    expect(screen.getByText("#0 to go")).toBeTruthy();
  });
});
