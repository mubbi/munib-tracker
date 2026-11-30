import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { ProphetsProfileCard, ProphetsTopicContent } from "@/components/prophets/topic-content";
import { getProphetsTopics } from "@/lib/prophets";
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
const topics = getProphetsTopics();
const linked = topics.find((topic) => topic.appLinks?.length);

describe("ProphetsTopicContent", () => {
  beforeEach(resetExpoRouterMock);

  it.each(topics.map((topic) => [topic.id, topic] as const))(
    "renders the %s topic summary",
    async (_id, topic) => {
      await renderWithTheme(<ProphetsTopicContent topic={topic} />);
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
    await renderWithTheme(<ProphetsTopicContent topic={bare} />);
    expect(screen.getByText(bare.summary)).toBeTruthy();
    expect(screen.queryByText("Practical steps")).toBeNull();
  });

  it("opens in-app links", async () => {
    if (!linked?.appLinks?.[0]) throw new Error("expected a topic with app links");
    await renderWithTheme(<ProphetsTopicContent topic={linked} />);
    await fireEvent.press(screen.getByText(linked.appLinks[0].label));
    expect(mockRouter.push).toHaveBeenCalledWith(linked.appLinks[0].route);
  });

  it("toggles lesson completion from the footer", async () => {
    await renderWithTheme(<ProphetsTopicContent topic={topics[0]} />);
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

describe("ProphetsTopicContent importance", () => {
  it("shows the importance pill when the topic has one", async () => {
    await renderWithTheme(
      <ProphetsTopicContent topic={{ ...topics[0], importance: "highly-recommended" }} />,
    );
    expect(screen.getByText("Highly recommended")).toBeTruthy();
  });
});

describe("ProphetsProfileCard", () => {
  it("renders every row and list section when the profile is full", async () => {
    await renderWithTheme(
      <ProphetsProfileCard
        profile={{
          nation: "Thamud",
          location: "Al-Hijr",
          era: "After Ad",
          mission: "Call to tawhid",
          challenges: ["Mockery"],
          miracles: ["The she-camel"],
          majorEvents: ["The blast"],
          lessons: ["Patience"],
          facts: ["Carved homes"],
        }}
      />,
    );
    for (const label of [
      "Nation / people",
      "Location",
      "Era",
      "Mission",
      "Challenges",
      "Miracles",
      "Major events",
      "Lessons",
      "Interesting facts",
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText("After Ad")).toBeTruthy();
    expect(screen.getByText("Call to tawhid")).toBeTruthy();
  });

  it("omits empty rows and sections", async () => {
    await renderWithTheme(
      <ProphetsProfileCard profile={{ challenges: [], lessons: [], facts: [] }} />,
    );
    for (const label of ["Nation / people", "Era", "Mission", "Challenges", "Lessons"]) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByText("Interesting facts")).toBeNull();
  });
});
