import { fireEvent, screen } from "@testing-library/react-native";

import { PartnerGoalCard, partnerGoalText } from "@/components/circles/partner/partner-goal-card";
import i18n from "@/i18n";
import { PARTNER_GOAL_PAGES, type PartnerGoal } from "@/lib/circles/partner";
import { renderWithTheme } from "@/test-support/render";

type CardProps = Parameters<typeof PartnerGoalCard>[0];

function cardElement(props: CardProps) {
  return <PartnerGoalCard {...props} />;
}

async function renderCard(overrides: Partial<CardProps> = {}) {
  const props: CardProps = {
    goal: { kind: "fard5" },
    onSaveGoal: jest.fn(),
    sharedToday: false,
    paused: false,
    looksMet: false,
    excused: false,
    busy: false,
    onShare: jest.fn(),
    onUnshare: jest.fn(),
    ...overrides,
  };
  const view = await renderWithTheme(cardElement(props));
  return { ...props, view };
}

const goalText = () => screen.getByTestId("partner-goal-text").props.children;

describe("partnerGoalText", () => {
  const t = i18n.t.bind(i18n);
  it.each([
    [{ kind: "fard5" }, "All five fard Salah"],
    [{ kind: "wird" }, "My daily wird"],
    [{ kind: "quranPages", pages: 1 }, "Read 1 page of Qur'an"],
    [{ kind: "custom", label: "Call my mother" }, "Call my mother"],
  ] as [PartnerGoal, string][])("%j → %s", (goal, text) => {
    expect(partnerGoalText(goal, t as never)).toBe(text);
  });
});

describe("PartnerGoalCard goal", () => {
  it("shows a saved wird goal and edits it into a page goal", async () => {
    const { onSaveGoal } = await renderCard({ goal: { kind: "wird" } });
    expect(goalText()).toBe("My daily wird");
    await fireEvent.press(screen.getByLabelText("Edit"));
    await fireEvent.press(screen.getByText("Qur'an pages"));
    const inc = `Increase Pages of Qur'an a day`;
    const dec = `Decrease Pages of Qur'an a day`;
    await fireEvent.press(screen.getByLabelText(inc));
    await fireEvent.press(screen.getByLabelText(inc));
    await fireEvent.press(screen.getByLabelText(dec));
    await fireEvent.press(screen.getByText("Save goal"));
    expect(onSaveGoal).toHaveBeenCalledWith({
      kind: "quranPages",
      pages: PARTNER_GOAL_PAGES.default + 1,
    });
    expect(screen.queryByText("Save goal")).toBeNull();
  });

  it("saves a plain wird goal from scratch", async () => {
    const { onSaveGoal } = await renderCard({ goal: null });
    await fireEvent.press(screen.getByText("Wird"));
    expect(screen.queryByLabelText("Your goal")).toBeNull();
    await fireEvent.press(screen.getByText("Save goal"));
    expect(onSaveGoal).toHaveBeenCalledWith({ kind: "wird" });
  });

  it("starts the stepper from a saved page goal and clamps at the bounds", async () => {
    const { onSaveGoal } = await renderCard({
      goal: { kind: "quranPages", pages: PARTNER_GOAL_PAGES.max },
    });
    expect(goalText()).toBe(`Read ${PARTNER_GOAL_PAGES.max} pages of Qur'an`);
    await fireEvent.press(screen.getByLabelText("Edit"));
    await fireEvent.press(screen.getByLabelText("Increase Pages of Qur'an a day"));
    await fireEvent.press(screen.getByText("Save goal"));
    expect(onSaveGoal).toHaveBeenCalledWith({ kind: "quranPages", pages: PARTNER_GOAL_PAGES.max });
  });

  it("never steps below the minimum page count", async () => {
    const { onSaveGoal } = await renderCard({
      goal: { kind: "quranPages", pages: PARTNER_GOAL_PAGES.min + 1 },
    });
    await fireEvent.press(screen.getByLabelText("Edit"));
    const dec = screen.getByLabelText("Decrease Pages of Qur'an a day");
    await fireEvent.press(dec);
    await fireEvent.press(screen.getByLabelText("Decrease Pages of Qur'an a day"));
    await fireEvent.press(screen.getByText("Save goal"));
    expect(onSaveGoal).toHaveBeenCalledWith({ kind: "quranPages", pages: PARTNER_GOAL_PAGES.min });
  });

  it("prefills a custom goal and saves the trimmed label", async () => {
    const { onSaveGoal } = await renderCard({ goal: { kind: "custom", label: "Walk" } });
    expect(goalText()).toBe("Walk");
    await fireEvent.press(screen.getByLabelText("Edit"));
    const field = screen.getByLabelText("Your goal");
    expect(field.props.value).toBe("Walk");
    await fireEvent.changeText(field, "  Visit family  ");
    await fireEvent.press(screen.getByText("Save goal"));
    expect(onSaveGoal).toHaveBeenCalledWith({ kind: "custom", label: "Visit family" });
  });

  it("needs a label before saving a custom goal", async () => {
    const { onSaveGoal } = await renderCard({ goal: null });
    await fireEvent.press(screen.getByText("Custom"));
    expect(screen.getByLabelText("Your goal").props.value).toBe("");
    await fireEvent.press(screen.getByText("Save goal"));
    expect(onSaveGoal).not.toHaveBeenCalled();
  });

  it("reopens the editor when the saved goal is cleared", async () => {
    const { view, ...props } = await renderCard({ goal: { kind: "fard5" } });
    expect(screen.queryByText("Save goal")).toBeNull();
    await view.rerender(cardElement({ ...props, goal: null }));
    expect(screen.getByText("Save goal")).toBeTruthy();
  });

  it("shows the goal without Edit or the editor when read-only", async () => {
    await renderCard({ goal: { kind: "fard5" }, readOnly: true });
    expect(goalText()).toBe("All five fard Salah");
    expect(screen.queryByLabelText("Edit")).toBeNull();
  });

  it("shows neither goal nor editor read-only without a goal", async () => {
    await renderCard({ goal: null, readOnly: true });
    expect(screen.queryByTestId("partner-goal-text")).toBeNull();
    expect(screen.queryByText("Save goal")).toBeNull();
  });
});

describe("PartnerGoalCard today", () => {
  it("un-shares today's 'done'", async () => {
    const { onUnshare } = await renderCard({ sharedToday: true });
    expect(screen.getByTestId("partner-shared-today")).toBeTruthy();
    await fireEvent.press(screen.getByText("Un-share today"));
    expect(onUnshare).toHaveBeenCalledTimes(1);
  });

  it("has no un-share button read-only", async () => {
    await renderCard({ sharedToday: true, readOnly: true });
    expect(screen.getByTestId("partner-shared-today")).toBeTruthy();
    expect(screen.queryByText("Un-share today")).toBeNull();
  });

  it("locks share while busy", async () => {
    const { onShare } = await renderCard({ busy: true });
    await fireEvent.press(screen.getByText("I did my goal today"));
    expect(onShare).not.toHaveBeenCalled();
  });

  it.each([
    [
      { excused: true, looksMet: true },
      "You're on an excused period — no expectations. Share only if you want to.",
    ],
    [
      { excused: false, looksMet: true },
      'All five fard Salah are logged — share "done" if you\'d like.',
    ],
    [
      { excused: false, looksMet: false },
      "Nothing shared yet today. Sharing is always optional — you can skip any day.",
    ],
  ])("explains today's state %j", async (state, text) => {
    await renderCard(state);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("shows the note but no share button read-only", async () => {
    await renderCard({ readOnly: true });
    expect(screen.getByText(/Nothing shared yet today/)).toBeTruthy();
    expect(screen.queryByText("I did my goal today")).toBeNull();
  });

  it("says sharing is paused instead of offering it", async () => {
    await renderCard({ paused: true, sharedToday: true });
    expect(
      screen.getByText('Sharing is paused. Your partners see "no signal" for you.'),
    ).toBeTruthy();
    expect(screen.queryByTestId("partner-shared-today")).toBeNull();
  });
});
