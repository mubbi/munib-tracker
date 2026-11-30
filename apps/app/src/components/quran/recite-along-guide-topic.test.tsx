import type { LearnGuideTopic } from "@munib-tracker/shared/types";
import { render } from "@testing-library/react-native";
import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";
import { ModuleTopicAside } from "@/components/jannah/module-topic-aside";
import { LearnGuideTopicContent } from "@/components/learn-guide/learn-guide-topic-content";
import { LearnTopicArticle } from "@/components/learn-guide/learn-topic-article";
import { ReciteAlongCard } from "@/components/quran/recite-along-card";
import { FatihahCheckCard } from "@/components/quran/recite-along-fatihah-card";
import { ReciteAlongGuideTopicScreen } from "@/components/quran/recite-along-guide-topic";
import { ReciteAlongInlineScope } from "@/components/quran/recite-along-inline";
import type { Passage } from "@/lib/quran-companion/types";
import type { LearnGuideConfig } from "@/lib/sectioned-guide";
import { buildLearnGuideTopic } from "@/test-support/fixtures/learn-guide";
import { lastProps } from "@/test-support/mock-calls";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/learn-guide/learn-topic-article", () => ({
  LearnTopicArticle: jest.fn(() => null),
}));
jest.mock("@/components/jannah/module-topic-aside", () => ({
  ModuleTopicAside: jest.fn(() => null),
}));
jest.mock("@/components/learn-guide/learn-guide-topic-content", () => ({
  LearnGuideTopicContent: jest.fn(() => null),
}));
jest.mock("@/components/quran/recite-along-card", () => ({ ReciteAlongCard: jest.fn(() => null) }));
jest.mock("@/components/quran/recite-along-fatihah-card", () => ({
  FatihahCheckCard: jest.fn(() => null),
}));
jest.mock("@/components/quran/recite-along-inline", () => ({
  ReciteAlongInlineScope: jest.fn(({ children }: { children: ReactNode }) => children),
}));

const KAHF: Passage = { surah: 18, ayahStart: 1, ayahEnd: 10 };
const TOPICS = [
  buildLearnGuideTopic({ id: "kahf", title: "Surat al-Kahf" }),
  buildLearnGuideTopic({ id: "ghusl", title: "Ghusl" }),
];

function buildConfig(): LearnGuideConfig<"core"> {
  return {
    ns: "friday",
    basePath: "/friday",
    guide: {
      getTopics: () => TOPICS,
      getTopic: (id) => TOPICS.find((topic) => topic.id === id),
      getSectionOrder: () => ["core"],
      getTopicsBySection: () => ({ core: TOPICS }),
    },
  };
}

const passagesFor = (topic: LearnGuideTopic) => (topic.id === "kahf" ? [KAHF] : []);

async function setup(props: Partial<Parameters<typeof ReciteAlongGuideTopicScreen>[0]> = {}) {
  await render(
    <ReciteAlongGuideTopicScreen config={buildConfig()} passagesFor={passagesFor} {...props} />,
  );
  return lastProps(jest.mocked(LearnTopicArticle));
}

type ArticleProps = Parameters<typeof LearnTopicArticle>[0];

function topicById(id: string): LearnGuideTopic {
  const topic = TOPICS.find((item) => item.id === id);
  if (!topic) throw new Error(id);
  return topic;
}

/** Renders a render-prop result so its (mocked) children record their props. */
async function mount(node: ReactNode) {
  await render(<View>{node}</View>);
}

describe("ReciteAlongGuideTopicScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetExpoRouterMock();
  });

  it("passes the route's topic and the guide namespace to the article", async () => {
    setMockSearchParams({ topic: "ghusl" });
    const article = await setup();
    expect(article.topic?.id).toBe("ghusl");
    expect(article.ns).toBe("friday");
    expect(article.basePath).toBe("/friday");
    expect(article.surface).toBe("jannah");
  });

  it("finds no topic without a route param or for an unknown id", async () => {
    expect((await setup()).topic).toBeUndefined();
    setMockSearchParams({ topic: "missing" });
    expect((await setup()).topic).toBeUndefined();
  });

  it("renders the topic aside with every topic and the current id", async () => {
    setMockSearchParams({ topic: "kahf" });
    const article: ArticleProps = await setup();
    await mount(article.aside(topicById("kahf")));
    expect(lastProps(jest.mocked(ModuleTopicAside))).toEqual(
      expect.objectContaining({ basePath: "/friday", topics: TOPICS, currentId: "kahf" }),
    );
  });

  it("adds a recite-along card with the topic's passages and title, and turns off inline buttons", async () => {
    const article: ArticleProps = await setup({
      cardTitle: (topic) => `Recite ${topic.title}`,
    });
    const kahf = topicById("kahf");
    const blocks = article.afterContent?.(kahf) as Array<ReactElement | null>;
    expect(blocks[0]).toBeNull();
    await mount(blocks);
    expect(lastProps(jest.mocked(ReciteAlongCard))).toEqual({
      passages: [KAHF],
      title: "Recite Surat al-Kahf",
    });

    await mount(article.children(kahf));
    expect(lastProps(jest.mocked(ReciteAlongInlineScope)).enabled).toBe(false);
    expect(lastProps(jest.mocked(LearnGuideTopicContent))).toEqual(
      expect.objectContaining({ topic: kahf, ns: "friday" }),
    );
  });

  it("keeps the inline per-ayah buttons on topics without passages", async () => {
    const article: ArticleProps = await setup();
    const ghusl = topicById("ghusl");
    await mount(article.afterContent?.(ghusl));
    expect(lastProps(jest.mocked(ReciteAlongCard))).toEqual({ passages: [], title: undefined });
    await mount(article.children(ghusl));
    expect(lastProps(jest.mocked(ReciteAlongInlineScope)).enabled).toBe(true);
  });

  it("adds the compact al-Fatihah check where the topic asks for it", async () => {
    const article: ArticleProps = await setup({ fatihahCheck: (topic) => topic.id === "ghusl" });
    await mount(article.afterContent?.(topicById("ghusl")));
    expect(lastProps(jest.mocked(FatihahCheckCard))).toEqual({ compact: true });

    jest.mocked(FatihahCheckCard).mockClear();
    const blocks = article.afterContent?.(topicById("kahf")) as Array<ReactElement | null>;
    expect(blocks[0]).toBeNull();
    await mount(blocks);
    expect(FatihahCheckCard).not.toHaveBeenCalled();
  });
});
