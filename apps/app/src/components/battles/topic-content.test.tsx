import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { BattlesTopicContent } from "@/components/battles/topic-content";
import { getBattlesTopics } from "@/lib/battles";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/components/guide-topic-footer",
  () => require("@/test-support/mocks/guide-topic-footer").guideTopicFooterMock,
);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock(
  "@/hooks/use-quran-ayah-range",
  () => require("@/test-support/mocks/use-quran-ayah-range").quranAyahRangeMock,
);

/** Real bundled topics — together they exercise every optional section. */
const topics = getBattlesTopics();
const linked = topics.find((topic) => topic.appLinks?.length);

describe("BattlesTopicContent", () => {
  beforeEach(resetExpoRouterMock);

  it.each(topics.map((topic) => [topic.id, topic] as const))(
    "renders the %s topic summary",
    async (_id, topic) => {
      await renderWithTheme(<BattlesTopicContent topic={topic} />);
      expect(screen.getByText(topic.summary)).toBeTruthy();
      expect(screen.getByLabelText(topic.id)).toBeTruthy();
    },
  );

  it("renders a bare topic without optional sections", async () => {
    const bare = {
      ...topics[0],
      importance: undefined,
      quran: undefined,
      hadith: undefined,
      actions: undefined,
      appLinks: undefined,
      disclaimer: undefined,
    };
    await renderWithTheme(<BattlesTopicContent topic={bare} />);
    expect(screen.getByText(bare.summary)).toBeTruthy();
    expect(screen.queryByText("Practical steps")).toBeNull();
  });

  it("opens in-app links", async () => {
    if (!linked?.appLinks?.[0]) throw new Error("expected a topic with app links");
    await renderWithTheme(<BattlesTopicContent topic={linked} />);
    await fireEvent.press(screen.getByText(linked.appLinks[0].label));
    expect(mockRouter.push).toHaveBeenCalledWith(linked.appLinks[0].route);
  });

  it("toggles lesson completion from the footer", async () => {
    await renderWithTheme(<BattlesTopicContent topic={topics[0]} />);
    const footer = screen.getByTestId("guide-topic-footer");
    expect(footer.props.accessibilityState).toEqual({ checked: false });
    await fireEvent.press(footer);
    await waitFor(() =>
      expect(screen.getByTestId("guide-topic-footer").props.accessibilityState).toEqual({
        checked: true,
      }),
    );
  });
});

describe("BattlesTopicContent battle details", () => {
  const base = topics.find((topic) => topic.battleDetails) ?? topics[0];

  it("shows only the required detail rows when optional facts are missing", async () => {
    const topic = {
      ...base,
      battleDetails: {
        location: "Test plain",
        outcome: "Decisive outcome",
        keyEvents: [],
        leadershipLesson: "Lead from the front",
        spiritualLesson: "Trust and patience",
      },
    };
    await renderWithTheme(<BattlesTopicContent topic={topic} />);
    expect(screen.getByText("Location")).toBeTruthy();
    expect(screen.getByText("Test plain")).toBeTruthy();
    expect(screen.getByText("Outcome")).toBeTruthy();
    expect(screen.getByText("Decisive outcome")).toBeTruthy();
    for (const label of [
      "Modern location",
      "Hijri date",
      "Year (CE)",
      "Muslim forces",
      "Opposing forces",
      "Muslim commander",
      "Opposing commander",
      "Conditions",
      "Key events",
      "Notable facts",
    ]) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  it("shows every optional detail row, key event and fact when present", async () => {
    const topic = {
      ...base,
      battleDetails: {
        location: "Test plain",
        modernLocation: "Modern town",
        hijriDate: "Ramadan 2 AH",
        gregorianYear: 624,
        muslimForces: "313",
        opposingForces: "1000",
        muslimCommander: "Commander A",
        opposingCommander: "Commander B",
        weather: "Rain the night before",
        outcome: "Decisive outcome",
        keyEvents: ["First event"],
        leadershipLesson: "Lead from the front",
        spiritualLesson: "Trust and patience",
        facts: ["A notable fact"],
      },
    };
    await renderWithTheme(<BattlesTopicContent topic={topic} />);
    for (const [label, value] of [
      ["Modern location", "Modern town"],
      ["Hijri date", "Ramadan 2 AH"],
      ["Year (CE)", "624"],
      ["Muslim forces", "313"],
      ["Opposing forces", "1000"],
      ["Muslim commander", "Commander A"],
      ["Opposing commander", "Commander B"],
      ["Conditions", "Rain the night before"],
    ]) {
      expect(screen.getByText(label as string)).toBeTruthy();
      expect(screen.getByText(value as string)).toBeTruthy();
    }
    expect(screen.getByText("Key events")).toBeTruthy();
    expect(screen.getByText("• First event")).toBeTruthy();
    expect(screen.getByText("Notable facts")).toBeTruthy();
    expect(screen.getByText("• A notable fact")).toBeTruthy();
  });
});
