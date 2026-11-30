import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { RootSearchPanel } from "@/components/quran/roots/root-search-panel";
import { rootLetters, rootToArabic } from "@/lib/quran-morphology/buckwalter";
import type { RootIndex } from "@/lib/quran-morphology/build-index";
import { rootCount } from "@/lib/quran-roots";
import { quranRootsStore } from "@/stores/quran-roots-store";
import { ancestorProps } from "@/test-support/fiber";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { buildFixtureIndex, seedRootIndex } from "@/test-support/quran-morphology";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
const mockPushRecentSearch = jest.fn(async (_query: string) => {});
jest.mock("@/lib/search-history", () => ({
  ...jest.requireActual("@/lib/search-history"),
  pushRecentSearch: (query: string) => mockPushRecentSearch(query),
}));

const PLACEHOLDER = "Root letters, e.g. ر ح م or r-h-m";
const ensure = jest.fn(async () => {});
let index: RootIndex;

beforeAll(async () => {
  index = await buildFixtureIndex();
});

function seed(value: RootIndex | null) {
  seedRootIndex(value);
  quranRootsStore.setState({ ensure });
}

async function setup(initialQuery?: string) {
  const onSearchText = jest.fn();
  await renderWithTheme(
    <RootSearchPanel initialQuery={initialQuery} onSearchText={onSearchText} />,
  );
  return { onSearchText };
}

const resultLabel = (root: string, idx: RootIndex = index) =>
  `Root ${rootToArabic(root)}, ${rootCount(idx, root)} occurrences`;

describe("RootSearchPanel", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    resetExpoRouterMock();
    mockPushRecentSearch.mockClear();
    seed(index);
  });

  it("shows the guardrail and nothing else until a query is typed", async () => {
    await setup();
    expect(screen.getByText(/Words that share a root are related in form/)).toBeTruthy();
    expect(screen.getByLabelText(PLACEHOLDER).props.autoFocus).toBe(true);
    expect(screen.queryByText("No root found")).toBeNull();
  });

  it("opens a root from the initial query and records the search", async () => {
    await setup("rHm");
    await fireEvent.press(await screen.findByLabelText(resultLabel("rHm")));
    expect(mockPushRecentSearch).toHaveBeenCalledWith("rHm");
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/roots/[root]",
      params: { root: "rHm" },
    });
    expect(screen.queryByText("Latin letters can match more than one root:")).toBeNull();
    expect(screen.queryByText("Root of the word you typed:")).toBeNull();
  });

  it("explains a root found through the whole word typed", async () => {
    await setup("الحمد");
    expect(await screen.findByText("Root of the word you typed:")).toBeTruthy();
    expect(screen.getByLabelText(resultLabel("Hmd"))).toBeTruthy();
  });

  it("lists every candidate when Latin letters match more than one root", async () => {
    const ambiguous: RootIndex = {
      ...index,
      roots: { ...index.roots, hmd: index.roots.Hmd ?? {} },
      counts: { ...index.counts, hmd: 1 },
    };
    seed(ambiguous);
    await setup("hmd");
    expect(await screen.findByText("Latin letters can match more than one root:")).toBeTruthy();
    expect(screen.getByLabelText(resultLabel("Hmd", ambiguous))).toBeTruthy();
    expect(screen.getByLabelText(resultLabel("hmd", ambiguous))).toBeTruthy();
  });

  it("suggests close roots and searches one when picked", async () => {
    await setup(rootToArabic("rHn"));
    expect(await screen.findByText("Did you mean")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: rootToArabic("rHm") }));
    expect(screen.getByLabelText(PLACEHOLDER).props.value).toBe(rootToArabic("rHm"));
    expect(await screen.findByLabelText(resultLabel("rHm"))).toBeTruthy();
  });

  it("offers text search without suggestions when nothing is close", async () => {
    const { onSearchText } = await setup("zzq");
    await fireEvent.press(await screen.findByText("Search the text instead"));
    expect(onSearchText).toHaveBeenCalledWith("zzq");
    expect(screen.queryByText("Did you mean")).toBeNull();
  });

  it("debounces typed input before searching", async () => {
    await setup();
    await fireEvent.changeText(screen.getByLabelText(PLACEHOLDER), "  ktb  ");
    expect(await screen.findByLabelText(resultLabel("ktb"))).toBeTruthy();
  });

  it("builds a root with the letter picker", async () => {
    await setup();
    await fireEvent.press(screen.getByText("Letters"));
    expect(screen.getByText("Pick the root letters")).toBeTruthy();
    for (const bw of ["r", "H", "m"]) {
      await fireEvent.press(screen.getByRole("button", { name: rootLetters(bw)[0] }));
    }
    await fireEvent.press(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(screen.queryByText("Pick the root letters")).toBeNull());
    expect(screen.getByLabelText(PLACEHOLDER).props.value).toBe(rootToArabic("rHm"));
    expect(await screen.findByLabelText(resultLabel("rHm"))).toBeTruthy();
  });

  it("closes the letter picker without changing the query", async () => {
    await setup("ktb");
    await fireEvent.press(screen.getByText("Letters"));
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByText("Pick the root letters")).toBeNull();
    expect(screen.getByLabelText(PLACEHOLDER).props.value).toBe("ktb");
  });

  it("renders no results while the index is missing", async () => {
    quranRootsStore.setState({ status: "ready", index: null, ensure });
    await setup("rHm");
    expect(screen.getByLabelText(PLACEHOLDER)).toBeTruthy();
    expect(screen.queryByLabelText(resultLabel("rHm"))).toBeNull();
    expect(screen.queryByText("No root found")).toBeNull();
  });

  it("says when the word has no root", async () => {
    await setup("هم");
    expect(
      await screen.findByText(
        "This word has no root in the Quranic Arabic Corpus (for example a particle, a pronoun or some proper nouns).",
      ),
    ).toBeTruthy();
  });

  it("focuses the first result on TV instead of the keyboard", async () => {
    onPlatform({ isTV: true });
    await setup("rHm");
    const row = await screen.findByLabelText(resultLabel("rHm"));
    expect(screen.getByLabelText(PLACEHOLDER).props.autoFocus).toBe(false);
    expect(ancestorProps(row, (props) => "hasTVPreferredFocus" in props).hasTVPreferredFocus).toBe(
      true,
    );
  });
});
