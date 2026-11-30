import type { CoachInsight } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

import { CoachInsightCard } from "./insight-card";

const BEST_TITLE = "A new personal best";
const BEST_BODY =
  "Your longest Salah streak yet: 12 days. Alhamdulillah — what you've done stays with you.";
const BEST_LABEL = `${BEST_TITLE}. ${BEST_BODY}`;

function insight(overrides: Partial<CoachInsight> = {}): CoachInsight {
  return {
    ruleId: "personal_best",
    kind: "celebrate",
    area: "fard",
    copyKey: "coach.rule.personal_best",
    params: { days: 12 },
    ...overrides,
  } as CoachInsight;
}

function renderCard(item: CoachInsight, onHide?: () => void) {
  return renderWithTheme(
    <CoachInsightCard insight={item} values={{ days: 12, done: 4, total: 7 }} onHide={onHide} />,
  );
}

beforeEach(() => {
  resetExpoRouterMock();
});

describe("CoachInsightCard", () => {
  const onPlatform = usePlatformSwitch();

  it("shows the kind, interpolated copy, evidence, action and hide", async () => {
    const onHide = jest.fn();
    await renderCard(
      insight({
        evidenceRef: "bukhari:6464",
        action: { route: "/habits", labelKey: "coach.action.habits" },
      }),
      onHide,
    );
    // Off TV the copy is plain text, not a focusable reading stop.
    expect(screen.queryByLabelText(BEST_LABEL)).toBeNull();
    expect(screen.getByText("Alhamdulillah")).toBeTruthy();
    expect(screen.getByText(BEST_TITLE)).toBeTruthy();
    expect(screen.getByText(BEST_BODY)).toBeTruthy();

    await fireEvent.press(
      screen.getByLabelText(
        "Evidence: Bukhari 6464 — the most beloved deed is the most regular, even if small",
      ),
    );
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: "/hadith/[collection]",
      params: { collection: "bukhari", q: "6464" },
    });

    await fireEvent.press(screen.getByText("Open habits"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/habits");

    await fireEvent.press(screen.getByText("Hide tips like this"));
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it("uses the variant body and skips a malformed evidence id", async () => {
    await renderCard(
      insight({
        ruleId: "improvement",
        kind: "suggest",
        copyKey: "coach.rule.improvement",
        variant: "quran",
        evidenceRef: "bukhari",
      }),
    );
    expect(screen.getByText("A small step")).toBeTruthy();
    expect(screen.getByText(/Days with the Qur'an: 4 of 7/)).toBeTruthy();
    expect(screen.queryByText(/^Bukhari/)).toBeNull();
    expect(screen.queryByText("Hide tips like this")).toBeNull();
  });

  it("never offers to hide the fallback celebration", async () => {
    await renderCard(
      insight({ ruleId: "showed_up", kind: "plan", copyKey: "coach.rule.showed_up" }),
      jest.fn(),
    );
    expect(screen.getByText("A gentle plan")).toBeTruthy();
    expect(screen.getByText("You showed up")).toBeTruthy();
    expect(screen.queryByText("Hide tips like this")).toBeNull();
  });

  it("offers only 'Hide' for a hideable insight without an action", async () => {
    const onHide = jest.fn();
    await renderCard(insight(), onHide);
    expect(screen.queryByText("Open habits")).toBeNull();
    await fireEvent.press(screen.getByText("Hide tips like this"));
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it("is read-only on TV: no hide, no phone-only action, copy is a reading stop", async () => {
    onPlatform({ isTV: true });
    await renderCard(
      insight({ action: { route: "/muhasabah", labelKey: "coach.action.muhasabah" } }),
      jest.fn(),
    );
    expect(screen.queryByText("Open muhasabah")).toBeNull();
    expect(screen.queryByText("Hide tips like this")).toBeNull();
    // Without a link or action the copy becomes a focusable reading stop.
    expect(screen.getByLabelText(BEST_LABEL).props.accessibilityRole).toBe("text");
  });

  it("keeps TV actions that work on any device, without a reading stop", async () => {
    onPlatform({ isTV: true });
    await renderCard(insight({ action: { route: "/habits", labelKey: "coach.action.habits" } }));
    await fireEvent.press(screen.getByText("Open habits"));
    expect(mockRouter.push).toHaveBeenCalledWith("/habits");
    expect(screen.queryByLabelText(BEST_LABEL)).toBeNull();
  });
});
