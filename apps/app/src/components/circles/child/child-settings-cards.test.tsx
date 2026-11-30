import { CIRCLE_LIMITS, KIDS_MODE_MAX_AGE } from "@munib-tracker/shared/circles";
import { fireEvent, screen } from "@testing-library/react-native";

import {
  ChildGraduationCard,
  ChildProfileCard,
  ChildRewardCard,
} from "@/components/circles/child/child-settings-cards";
import type { ChildProfile } from "@/lib/circles/api";
import { makeChildProfile } from "@/test-support/circles";
import { renderWithTheme } from "@/test-support/render";

const REWARD_PLACEHOLDER = "e.g. Park trip";

async function pressTimes(label: string, times: number) {
  for (let i = 0; i < times; i++) await fireEvent.press(screen.getByLabelText(label));
}

describe("ChildRewardCard", () => {
  async function renderReward(child: ChildProfile) {
    const onSave = jest.fn();
    const view = await renderWithTheme(<ChildRewardCard child={child} onSave={onSave} />);
    return { onSave, view };
  }

  it("starts a new reward at 7 days with Save disabled and no Remove", async () => {
    const { onSave } = await renderReward(makeChildProfile({ reward: null }));
    expect(screen.getByText("All five for 7 days")).toBeTruthy();
    expect(screen.queryByText("Remove reward")).toBeNull();
    await fireEvent.press(screen.getByText("Save reward"));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves a trimmed title with the stepped day count", async () => {
    const { onSave } = await renderReward(makeChildProfile({ reward: null }));
    await fireEvent.changeText(screen.getByPlaceholderText(REWARD_PLACEHOLDER), "  Park trip ");
    await pressTimes("Increase Days needed", 2);
    await pressTimes("Decrease Days needed", 1);
    expect(screen.getByText("All five for 8 days")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save reward"));
    expect(onSave).toHaveBeenCalledWith({ reward: { title: "Park trip", days: 8 } });
  });

  it("never steps below one day", async () => {
    await renderReward(makeChildProfile({ reward: { title: "Ice cream", days: 2 } }));
    await pressTimes("Decrease Days needed", 1);
    expect(screen.getByText("All five for 1 day")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Decrease Days needed"));
    expect(screen.getByText("All five for 1 day")).toBeTruthy();
  });

  it("caps the day count at the reward maximum", async () => {
    const max = CIRCLE_LIMITS.rewardMaxDays;
    await renderReward(makeChildProfile({ reward: { title: "Bike", days: max } }));
    await fireEvent.press(screen.getByLabelText("Increase Days needed"));
    expect(screen.getByText(`All five for ${max} days`)).toBeTruthy();
  });

  it("prefills a saved reward and removes it", async () => {
    const { onSave } = await renderReward(makeChildProfile({ reward: { title: "Zoo", days: 10 } }));
    expect(screen.getByPlaceholderText(REWARD_PLACEHOLDER).props.value).toBe("Zoo");
    expect(screen.getByText("All five for 10 days")).toBeTruthy();
    await fireEvent.press(screen.getByText("Remove reward"));
    expect(onSave).toHaveBeenCalledWith({ reward: null });
  });

  it("re-seeds from the server copy when the saved reward changes", async () => {
    const onSave = jest.fn();
    const { view } = await renderReward(makeChildProfile({ reward: { title: "Zoo", days: 10 } }));
    await view.rerender(
      <ChildRewardCard child={makeChildProfile({ reward: null })} onSave={onSave} />,
    );
    expect(screen.getByPlaceholderText(REWARD_PLACEHOLDER).props.value).toBe("");
    expect(screen.getByText("All five for 7 days")).toBeTruthy();
  });
});

describe("ChildProfileCard", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-06-15T12:00:00.000Z") });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  async function renderProfile(child: ChildProfile) {
    const onSave = jest.fn();
    const view = await renderWithTheme(<ChildProfileCard child={child} onSave={onSave} />);
    return { onSave, view };
  }

  it("saves a trimmed nickname and the stepped birth year", async () => {
    const { onSave } = await renderProfile(makeChildProfile({ nickname: "Ali", birthYear: 2018 }));
    expect(screen.getByText("Birth year: 2018")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Nickname"), "  Zayd ");
    await pressTimes("Increase Birth year", 1);
    await fireEvent.press(screen.getByText("Save changes"));
    expect(onSave).toHaveBeenCalledWith({ nickname: "Zayd", birthYear: 2019 });
  });

  it("keeps Save disabled for a blank nickname", async () => {
    const { onSave } = await renderProfile(makeChildProfile());
    await fireEvent.changeText(screen.getByLabelText("Nickname"), "   ");
    await fireEvent.press(screen.getByText("Save changes"));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("never steps past this year", async () => {
    await renderProfile(makeChildProfile({ birthYear: 2026 }));
    await fireEvent.press(screen.getByLabelText("Increase Birth year"));
    expect(screen.getByText("Birth year: 2026")).toBeTruthy();
  });

  it("floors the year at the kids-mode range", async () => {
    const floor = 2026 - KIDS_MODE_MAX_AGE;
    await renderProfile(makeChildProfile({ birthYear: floor + 1 }));
    await pressTimes("Decrease Birth year", 1);
    expect(screen.getByText(`Birth year: ${floor}`)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Decrease Birth year"));
    expect(screen.getByText(`Birth year: ${floor}`)).toBeTruthy();
  });

  it("keeps an older stored year as the floor instead of jumping", async () => {
    const older = 2026 - KIDS_MODE_MAX_AGE - 2;
    const { onSave } = await renderProfile(makeChildProfile({ birthYear: older }));
    await fireEvent.press(screen.getByLabelText("Decrease Birth year"));
    expect(screen.getByText(`Birth year: ${older}`)).toBeTruthy();
    await fireEvent.press(screen.getByText("Save changes"));
    expect(onSave).toHaveBeenCalledWith({ nickname: "Ali", birthYear: older });
  });

  it("re-seeds when the saved profile changes", async () => {
    const onSave = jest.fn();
    const { view } = await renderProfile(makeChildProfile({ nickname: "Ali", birthYear: 2018 }));
    await view.rerender(
      <ChildProfileCard
        child={makeChildProfile({ nickname: "Bilal", birthYear: 2020 })}
        onSave={onSave}
      />,
    );
    expect(screen.getByLabelText("Nickname").props.value).toBe("Bilal");
    expect(screen.getByText("Birth year: 2020")).toBeTruthy();
  });
});

describe("ChildGraduationCard", () => {
  it.each([
    [false, true],
    [true, false],
  ])("graduationUnlocked=%s → saves %s", async (unlocked, next) => {
    const onSave = jest.fn();
    await renderWithTheme(
      <ChildGraduationCard
        child={makeChildProfile({ graduationUnlocked: unlocked })}
        onSave={onSave}
      />,
    );
    const toggle = screen.getByLabelText("Allow moving to their own account now");
    expect(toggle.props.accessibilityState).toMatchObject({ checked: unlocked });
    await fireEvent.press(toggle);
    expect(onSave).toHaveBeenCalledWith({ graduationUnlocked: next });
  });
});
