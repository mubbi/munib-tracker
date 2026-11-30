import { fireEvent, screen, within } from "@testing-library/react-native";
import { Text } from "react-native";

import {
  findDuplicateDestinations,
  type LearnHubItem,
  LearnHubScreen,
  type LearnHubSection,
  LearnProgressSummary,
} from "@/components/learn-guide/learn-hub-screen";
import i18n from "@/i18n";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { renderWithProviders } from "@/test-support/render";

jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);
jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("expo-audio", () => require("@/test-support/mocks/expo-audio").expoAudioMock);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);

beforeEach(resetExpoRouterMock);

const icon = { ios: "book.fill", android: "menu_book", web: "menu_book" } as const;

const sections: LearnHubSection[] = [
  {
    id: "basics",
    title: "Basics",
    hint: "Start here",
    items: [
      { id: "intro", icon, title: "Introduction", href: "/jannah/intro" },
      { id: "ranks", icon, title: "Ranks", subtitle: "Levels of Jannah", href: "/jannah/ranks" },
    ],
  },
  { id: "featured", title: "Featured", children: <Text>featured block</Text> },
];
const tools: LearnHubItem[] = [
  { id: "glossary", icon, title: "Glossary", href: "/jannah/glossary", hue: "sage" },
];

const renderHub = (props: Partial<Parameters<typeof LearnHubScreen>[0]> = {}) =>
  renderWithProviders(
    <LearnHubScreen
      ns="jannah"
      basePath="/jannah"
      sections={sections}
      tools={tools}
      quiz
      progress={{ title: "Lessons", completed: 2, total: 5, href: "/jannah/progress" }}
      footer={<Text>footer block</Text>}
      {...props}
    />,
  );

describe("LearnHubScreen", () => {
  it("renders intro, progress, sections, tools and disclaimer from config", async () => {
    await renderHub();

    expect(screen.getByText(i18n.t("jannah.intro"))).toBeTruthy();
    expect(screen.getByText("Basics")).toBeTruthy();
    expect(screen.getByText("Start here")).toBeTruthy();
    expect(screen.getByText("featured block")).toBeTruthy();
    expect(screen.getByText("footer block")).toBeTruthy();
    expect(screen.getByText(i18n.t("jannah.disclaimer"))).toBeTruthy();
    expect(
      screen.getByText(i18n.t("learnKit.progressCount", { completed: 2, total: 5 })),
    ).toBeTruthy();
  });

  it("puts the quiz last inside Tools, after the content it tests (G-31)", async () => {
    await renderHub();

    const toolsCard = screen.getByTestId("learn-hub-tools");
    expect(within(toolsCard).getByText(i18n.t("learnKit.toolsTitle"))).toBeTruthy();
    expect(within(toolsCard).getByText("Glossary")).toBeTruthy();
    expect(within(toolsCard).getByText(i18n.t("common.learnQuiz.title"))).toBeTruthy();
    expect(screen.getAllByText(i18n.t("common.learnQuiz.title"))).toHaveLength(1);

    await fireEvent.press(within(toolsCard).getByText(i18n.t("common.learnQuiz.title")));
    expect(mockRouter.push).toHaveBeenCalledWith("/jannah/quiz");
  });

  it("opens topics and the progress route", async () => {
    await renderHub();

    await fireEvent.press(screen.getByText("Ranks"));
    expect(mockRouter.push).toHaveBeenCalledWith("/jannah/ranks");
    await fireEvent.press(screen.getByTestId("learn-progress-summary"));
    expect(mockRouter.push).toHaveBeenCalledWith("/jannah/progress");
  });

  it("does not show a roadmap / version pill (C-15)", async () => {
    await renderHub();
    expect(screen.queryByText(/V1/)).toBeNull();
  });

  it("shows a retry card when the corpus fails to load, and retries (G-35)", async () => {
    const retry = jest.fn();
    await renderHub({ content: { ready: false, error: new Error("chunk"), retry } });

    expect(screen.queryByText("Basics")).toBeNull();
    expect(screen.getByText(i18n.t("learnKit.loadFailed"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: i18n.t("common.tryAgain") }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("shows a skeleton, not 'still loading' copy, while the corpus loads (G-36)", async () => {
    await renderHub({ content: { ready: false } });

    expect(screen.queryByText("Basics")).toBeNull();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.queryByText(i18n.t("common.loadingContentHint"))).toBeNull();
  });
});

describe("findDuplicateDestinations (C-16)", () => {
  it("is empty for one entry per destination", () => {
    expect(findDuplicateDestinations(sections, tools)).toEqual([]);
  });

  it("names a destination listed twice", () => {
    expect(
      findDuplicateDestinations(sections, [
        ...tools,
        { id: "ranks", icon, title: "Ranks again", href: "/jannah/ranks" },
      ]),
    ).toEqual(["ranks"]);
  });
});

describe("LearnProgressSummary", () => {
  it("renders a static summary without a link on the progress route", async () => {
    await renderWithProviders(<LearnProgressSummary title="Lessons" completed={1} total={4} />);

    expect(screen.getByText("Lessons")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByLabelText("Lessons").props.accessibilityRole).toBe("progressbar");
  });
});

describe("LearnHubScreen disabled items and related card", () => {
  it("renders a disabled item as a non-pressable row and a related card", async () => {
    await renderWithProviders(
      <LearnHubScreen
        ns="jannah"
        basePath="/jannah"
        sections={[
          {
            id: "s",
            title: "Section",
            items: [
              {
                id: "soon",
                icon,
                title: "Tafsir",
                badge: "Coming soon",
                href: "/x",
                disabled: true,
              },
              { id: "ready", icon, title: "Ready", href: "/y" },
            ],
          },
        ]}
        related={{
          title: "Related",
          items: [{ id: "rel", icon, title: "Seerah", href: "/seerah" }],
        }}
      />,
    );

    const soon = screen.getByTestId("learn-disabled-soon");
    expect(soon.props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(soon);
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(screen.getByText("Coming soon")).toBeTruthy();

    const related = within(screen.getByTestId("learn-hub-related"));
    await fireEvent.press(related.getByText("Seerah"));
    expect(mockRouter.push).toHaveBeenCalledWith("/seerah");
  });
});

describe("LearnHubScreen options", () => {
  afterEach(resetMockWindowSize);

  it("uses custom intro, quiz route and disclaimer, and skips empty sections", async () => {
    await renderHub({
      intro: "Custom intro",
      quiz: "/elsewhere/quiz",
      disclaimerKey: "common.done",
      sections: [
        ...sections,
        { id: "empty", title: "Empty section", items: [] },
        { id: "bare", title: "Bare section" },
      ],
    });
    expect(screen.getByText("Custom intro")).toBeTruthy();
    expect(screen.queryByText(i18n.t("jannah.intro"))).toBeNull();
    expect(screen.getByText(i18n.t("common.done"))).toBeTruthy();
    expect(screen.queryByText(i18n.t("jannah.disclaimer"))).toBeNull();
    expect(screen.queryByText("Empty section")).toBeNull();
    expect(screen.queryByText("Bare section")).toBeNull();
    await fireEvent.press(screen.getByText(i18n.t("common.learnQuiz.title")));
    expect(mockRouter.push).toHaveBeenCalledWith("/elsewhere/quiz");
  });

  it("hides the intro and disclaimer when set to null, and has no tools card without tools", async () => {
    await renderHub({ intro: null, disclaimerKey: null, tools: undefined, quiz: false });
    expect(screen.queryByText(i18n.t("jannah.intro"))).toBeNull();
    expect(screen.queryByText(i18n.t("jannah.disclaimer"))).toBeNull();
    expect(screen.queryByTestId("learn-hub-tools")).toBeNull();
  });

  it("warns in development about a destination listed twice", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await renderHub({
        tools: [...tools, { id: "intro", icon, title: "Intro again", href: "/jannah/intro" }],
      });
      expect(warn).toHaveBeenCalledWith("LearnHubScreen(jannah): duplicate destinations", [
        "intro",
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it("skips the duplicate check outside development", async () => {
    const globals = globalThis as { __DEV__: boolean };
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    globals.__DEV__ = false;
    try {
      await renderHub({
        tools: [...tools, { id: "intro", icon, title: "Intro again", href: "/jannah/intro" }],
      });
      expect(warn).not.toHaveBeenCalledWith(
        "LearnHubScreen(jannah): duplicate destinations",
        expect.anything(),
      );
    } finally {
      globals.__DEV__ = true;
      warn.mockRestore();
    }
  });

  it("moves progress and tools into the aside on wide screens", async () => {
    setMockWindowSize(1300, 900);
    await renderHub();
    const toolsCard = screen.getByTestId("learn-hub-tools");
    expect(within(toolsCard).getByText("Glossary")).toBeTruthy();
    expect(screen.getByText("Basics")).toBeTruthy();
    expect(screen.getByTestId("learn-progress-summary")).toBeTruthy();
  });

  it("goes back to the given fallback when there is no history", async () => {
    await renderHub({ backHref: "/library" });
    await fireEvent.press(screen.getByRole("button", { name: i18n.t("common.goBack") }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/library");
  });
});

describe("findDuplicateDestinations without tools", () => {
  it("checks the sections alone", () => {
    expect(
      findDuplicateDestinations([
        ...sections,
        { id: "again", title: "Again", items: [{ id: "intro", icon, title: "I", href: "/i" }] },
      ]),
    ).toEqual(["intro"]);
  });
});

describe("LearnProgressSummary edge cases", () => {
  it("shows an empty bar and the hint when there are no lessons", async () => {
    await renderWithProviders(
      <LearnProgressSummary
        title="Lessons"
        completed={0}
        total={-3}
        hint="Mark lessons complete as you read"
        href="/jannah/progress"
      />,
    );
    expect(screen.getByText("Mark lessons complete as you read")).toBeTruthy();
    expect(screen.getByLabelText("Lessons").props.accessibilityValue).toEqual(
      expect.objectContaining({ now: 0 }),
    );
    expect(screen.getByTestId("learn-progress-summary").props.accessibilityLabel).toBe(
      `Lessons. ${i18n.t("learnKit.progressCount", { completed: 0, total: 0 })}. Mark lessons complete as you read`,
    );
  });
});
