import type { DuaItem, ZikrItem } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { KidsDuasTab } from "@/components/circles/kids/kids-duas-tab";
import type { ContentCorpusState } from "@/hooks/use-content-corpus";
import { useContentCorpus } from "@/hooks/use-content-corpus";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/audio-player-context",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock("@/hooks/use-content-corpus", () => ({ useContentCorpus: jest.fn() }));
// Corpus handles only — the tab never reads them itself (useContentCorpus is mocked).
jest.mock("@/lib/content-loaders", () => ({ DUA_CORPUS: { id: "duas" } }));
jest.mock("@/lib/zikr", () => ({ ZIKR_CORPUS: { id: "adhkar" } }));

function corpus<T>(overrides: Partial<ContentCorpusState<T>> = {}): ContentCorpusState<T> {
  return {
    items: [],
    ready: true,
    failed: false,
    error: undefined,
    retry: jest.fn(),
    ...overrides,
  };
}

function dua(overrides: Partial<DuaItem> = {}): DuaItem {
  return {
    id: "hisn-1",
    categoryId: "morning" as DuaItem["categoryId"],
    title: "Upon waking up",
    arabic: "الحمد لله",
    translation: "Praise be to Allah who gave us life",
    ...overrides,
  };
}

function setCorpora(duas: ContentCorpusState<DuaItem>, adhkar: ContentCorpusState<ZikrItem>) {
  jest
    .mocked(useContentCorpus)
    .mockImplementation(((c: { id: string }) => (c.id === "duas" ? duas : adhkar)) as never);
}

beforeEach(() => {
  resetExpoRouterMock();
  resetAudioPlayerMock();
});

describe("KidsDuasTab", () => {
  it("shows skeleton rows until both datasets are ready", async () => {
    setCorpora(corpus({ ready: false }), corpus());
    await renderWithTheme(<KidsDuasTab />);
    expect(screen.getByLabelText("Loading…")).toBeTruthy();
  });

  it("lists the curated duas then adhkar, opening each in its own detail screen", async () => {
    const zikr = buildZikrItem({
      id: "anytime-istighfar",
      title: "Istighfar",
      arabic: "أستغفر الله",
      translation: "I seek Allah's forgiveness",
    });
    setCorpora(
      corpus({ items: [dua(), dua({ id: "not-for-kids", title: "Hidden" })] }),
      corpus({ items: [zikr] }),
    );
    await renderWithTheme(<KidsDuasTab />);
    expect(screen.queryByText("Hidden")).toBeNull();
    expect(screen.getByText("Praise be to Allah who gave us life")).toBeTruthy();
    expect(screen.getByText("أستغفر الله")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Upon waking up"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/dua/detail/[id]",
      params: { id: "hisn-1" },
    });
    await fireEvent.press(screen.getByLabelText("Istighfar"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: "/zikr/detail/[id]",
      params: { id: "anytime-istighfar" },
    });
  });

  it("offers Listen only for items with existing audio", async () => {
    setCorpora(
      corpus({ items: [dua({ audioUri: "https://cdn.example/a.mp3" })] }),
      corpus({ items: [buildZikrItem({ id: "anytime-istighfar", title: "Istighfar" })] }),
    );
    await renderWithTheme(<KidsDuasTab />);
    const listen = screen.getAllByText("Listen");
    expect(listen).toHaveLength(1);
    await fireEvent.press(listen[0]);
    expect(mockAudioPlayer.play).toHaveBeenCalledWith([
      expect.objectContaining({ id: "hisn-1", uri: "https://cdn.example/a.mp3" }),
    ]);
  });

  it("retries only the dataset that failed (duas)", async () => {
    const duas = corpus<DuaItem>({ failed: true, error: new Error("chunk") });
    const adhkar = corpus<ZikrItem>();
    setCorpora(duas, adhkar);
    await renderWithTheme(<KidsDuasTab />);
    await fireEvent.press(screen.getByText("Try again"));
    expect(duas.retry).toHaveBeenCalledTimes(1);
    expect(adhkar.retry).not.toHaveBeenCalled();
  });

  it("retries only the dataset that failed (adhkar)", async () => {
    const duas = corpus<DuaItem>();
    const adhkar = corpus<ZikrItem>({ failed: true, error: new Error("chunk") });
    setCorpora(duas, adhkar);
    await renderWithTheme(<KidsDuasTab />);
    await fireEvent.press(screen.getByText("Try again"));
    expect(adhkar.retry).toHaveBeenCalledTimes(1);
    expect(duas.retry).not.toHaveBeenCalled();
  });

  it("retries both when both failed", async () => {
    const duas = corpus<DuaItem>({ failed: true, error: new Error("a") });
    const adhkar = corpus<ZikrItem>({ failed: true, error: new Error("b") });
    setCorpora(duas, adhkar);
    await renderWithTheme(<KidsDuasTab />);
    await fireEvent.press(screen.getByText("Try again"));
    expect(duas.retry).toHaveBeenCalledTimes(1);
    expect(adhkar.retry).toHaveBeenCalledTimes(1);
  });
});
