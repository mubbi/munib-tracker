import { fireEvent, screen } from "@testing-library/react-native";

import type { CategoryHue } from "@/components/ui/use-category-hue";
import { ZikrCaughtUpCard, ZikrDueCard } from "@/components/zikr/zikr-due-card";
import type { TimedAdhkarSet } from "@/lib/adhkar-session";
import { ancestorProps } from "@/test-support/fiber";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

const HUE: CategoryHue = { icon: "#0a0", text: "#070", soft: "#efe", border: "#cfc" };

function buildSet(state: Partial<TimedAdhkarSet["state"]> = {}): TimedAdhkarSet {
  return {
    scope: { categoryId: "morning" },
    window: {},
    state: { completed: 0, total: 5, status: "pending", ...state } as TimedAdhkarSet["state"],
  };
}

type Props = Parameters<typeof ZikrDueCard>[0];

async function renderCard(overrides: Partial<Props> = {}) {
  const onPress = jest.fn();
  await renderWithTheme(
    <ZikrDueCard
      set={buildSet()}
      title="Morning Adhkar"
      icon={{ ios: "sun.max", android: "wb_sunny", web: "wb_sunny" }}
      hue={HUE}
      onPress={onPress}
      {...overrides}
    />,
  );
  return onPress;
}

describe("ZikrDueCard", () => {
  it("offers Start for a pending set and opens it on press", async () => {
    const onPress = await renderCard();
    const card = screen.getByLabelText("Morning Adhkar, Pending, 0/5 done. Start");
    expect(screen.getByText("Start", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText("0/5")).toBeTruthy();
    await fireEvent.press(card);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("offers Continue with the remaining count for a set in progress", async () => {
    await renderCard({ set: buildSet({ completed: 2, total: 5, status: "inProgress" }) });
    expect(
      screen.getByLabelText("Morning Adhkar, In progress, 2/5 done. Continue · 3 left"),
    ).toBeTruthy();
    expect(screen.getByText("Continue · 3 left", { includeHiddenElements: true })).toBeTruthy();
  });

  it("shows an empty progress bar when the set has no items", async () => {
    await renderCard({ set: buildSet({ completed: 0, total: 0 }) });
    expect(screen.getByText("0/0")).toBeTruthy();
    const bar = screen.getByLabelText("Morning Adhkar", { exact: true });
    expect(ancestorProps(bar, (p) => "value" in p).value).toBe(0);
  });

  it("does not request TV focus off TV", async () => {
    await renderCard({ preferredFocus: true });
    const card = screen.getByLabelText(/Morning Adhkar, Pending/);
    expect(ancestorProps(card, (p) => p.haptic === "light").hasTVPreferredFocus).toBeUndefined();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("requests preferred focus when asked", async () => {
      await renderCard({ preferredFocus: true });
      const card = screen.getByLabelText(/Morning Adhkar, Pending/);
      expect(ancestorProps(card, (p) => p.haptic === "light").hasTVPreferredFocus).toBe(true);
    });

    it("leaves focus alone without preferredFocus", async () => {
      await renderCard();
      const card = screen.getByLabelText(/Morning Adhkar, Pending/);
      expect(ancestorProps(card, (p) => p.haptic === "light").hasTVPreferredFocus).toBeUndefined();
    });
  });
});

describe("ZikrCaughtUpCard", () => {
  it("renders the title and body", async () => {
    await renderWithTheme(<ZikrCaughtUpCard title="All caught up" body="Come back after Asr" />);
    expect(screen.getByText("All caught up")).toBeTruthy();
    expect(screen.getByText("Come back after Asr")).toBeTruthy();
  });
});
