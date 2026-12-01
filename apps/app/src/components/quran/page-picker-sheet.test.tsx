import { fireEvent, screen } from "@testing-library/react-native";

import { PagePickerSheet } from "@/components/quran/page-picker-sheet";
import type { PageListEntry } from "@/lib/quran-meta";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

// `PAGE_LIST` is read at import time, so the fixture rows live inside the factory.
jest.mock("@/lib/quran-meta", () => {
  const fatihah = {
    surah: 1,
    surahNameEnglish: "The Opening",
    surahNameArabic: "الفاتحة",
    surahNameTransliteration: "Al-Fatihah",
  };
  const baqarah = {
    surah: 2,
    surahNameEnglish: "The Cow",
    surahNameArabic: "البقرة",
    surahNameTransliteration: "Al-Baqarah",
  };
  const pages: PageListEntry[] = [
    { page: 1, ayah: 1, juz: 1, ...fatihah },
    { page: 2, ayah: 1, juz: 1, ...baqarah },
    { page: 12, ayah: 77, juz: 1, ...baqarah },
  ];
  return { ...jest.requireActual("@/lib/quran-meta"), getPageList: () => pages };
});

// FlatList batches its cell updates on a 50 ms setTimeout after every re-render; under
// load that timer lands after a test's last act. Fake timers keep it pending until
// RNTL's cleanup unmounts the list (which clears it).
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

type Props = Parameters<typeof PagePickerSheet>[0];

async function renderSheet(overrides: Partial<Props> = {}) {
  const props: Props = {
    visible: true,
    // Page 1: the list opens scrolled to the current page, so every fixture row renders.
    selectedPage: 1,
    onSelect: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<PagePickerSheet {...props} />);
  return props;
}

async function search(query: string) {
  await fireEvent.changeText(screen.getByPlaceholderText("Search page or surah…"), query);
}

describe("PagePickerSheet", () => {
  it("lists every page with its surah, ayah and juz", async () => {
    await renderSheet();
    expect(screen.getByText("Page 12")).toBeTruthy();
    expect(screen.getByText("Al-Baqarah · 2:77 · Juz 1")).toBeTruthy();
  });

  it("marks the current page as selected", async () => {
    await renderSheet({ selectedPage: 2 });
    expect(screen.getByRole("button", { name: /Page 2 /, selected: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Page 12/, selected: false })).toBeTruthy();
  });

  it.each([
    ["12", ["Page 12"], ["Page 2"]],
    ["cow", ["Page 2", "Page 12"], ["Page 1"]],
    ["fatihah", ["Page 1"], ["Page 12"]],
    ["   ", ["Page 1", "Page 2", "Page 12"], []],
  ])("filters by %p", async (query, shown, hidden) => {
    await renderSheet();
    await search(query);
    for (const label of shown) expect(screen.getByText(label)).toBeTruthy();
    for (const label of hidden) expect(screen.queryByText(label)).toBeNull();
  });

  it("opens scrolled to the current page on phones too (G-19)", async () => {
    await renderSheet({ selectedPage: 12 });
    expect(screen.getByTestId("page-picker-list").props.initialScrollIndex).toBe(2);
  });

  it("uses the default keyboard so surah names can be typed", async () => {
    await renderSheet();
    expect(screen.getByPlaceholderText("Search page or surah…").props.keyboardType).not.toBe(
      "number-pad",
    );
  });

  it("selects a page and closes", async () => {
    const props = await renderSheet();
    await fireEvent.press(screen.getByText("Page 12"));
    expect(props.onSelect).toHaveBeenCalledWith(12);
    expect(props.onClose).toHaveBeenCalled();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("gives the current page preferred focus", async () => {
      await renderSheet({ selectedPage: 2 });
      const current = screen.getByRole("button", { name: /Page 2 /, selected: true });
      expect(current.props.hasTVPreferredFocus).toBe(true);
    });
  });
});
