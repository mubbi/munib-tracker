import type { HadithItem } from "@munib-tracker/shared/types";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { PolarHadithCard } from "@/components/polar/polar-hadith-card";
import { deferred } from "@/test-support/async";
import { buildHadithItem } from "@/test-support/fixtures/hadith";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

// The hadith comes from the cache-first Sahih Muslim collection; here stand-in
// rows built around the locator words (no hadith text lives in this suite).
const mockEnsureHadithItem = jest.fn();
jest.mock("@/lib/prayer-info", () => ({
  ...jest.requireActual("@/lib/prayer-info"),
  ensureHadithItem: (id: string) => mockEnsureHadithItem(id),
}));

// The corpus id stays the real one unless a test swaps it.
let mockHadithId: string | null = null;
jest.mock("@/lib/polar-hadith", () => {
  const actual = jest.requireActual("@/lib/polar-hadith");
  // A live getter (object spread would read it once, at mock creation).
  return Object.defineProperty({ ...actual }, "POLAR_HADITH_ID", {
    get: () => mockHadithId ?? actual.POLAR_HADITH_ID,
  });
});

const ARABIC_FOUND = "قبل قلنا يا رسول الله فذلك مثال اقدروا له قدره بعد";
const ENGLISH_FOUND = "Earlier. A question was asked? He said: you must make an estimate of it.";

const row = (overrides: Partial<HadithItem> = {}) =>
  buildHadithItem({
    id: "muslim:7373",
    collection: "muslim",
    number: "7373",
    reference: "Sahih Muslim 7373",
    arabic: ARABIC_FOUND,
    english: ENGLISH_FOUND,
    ...overrides,
  });

const UNAVAILABLE = "The passage could not be shown here. Open the full hadith in the library.";

beforeEach(() => {
  resetExpoRouterMock();
  mockHadithId = null;
  mockEnsureHadithItem.mockReset().mockResolvedValue(row());
});

describe("PolarHadithCard", () => {
  it("shows a loading placeholder until the dataset row arrives", async () => {
    const load = deferred<HadithItem>();
    mockEnsureHadithItem.mockReturnValue(load.promise);
    await renderWithTheme(<PolarHadithCard />);

    expect(screen.getByLabelText("Loading…")).toBeTruthy();
    expect(screen.queryByTestId("polar-hadith-card")).toBeNull();

    await act(async () => load.resolve(row()));
    expect(screen.getByTestId("polar-hadith-arabic")).toBeTruthy();
    expect(screen.queryByLabelText("Loading…")).toBeNull();
  });

  it("shows only the Arabic passage when the English anchor is not in the row", async () => {
    mockEnsureHadithItem.mockResolvedValue(row({ english: "A different translation." }));
    await renderWithTheme(<PolarHadithCard />);

    await waitFor(() => expect(screen.getByTestId("polar-hadith-arabic")).toBeTruthy());
    expect(screen.getByTestId("polar-hadith-arabic").props.children).toBe(
      "… قلنا يا رسول الله فذلك مثال اقدروا له قدره …",
    );
    expect(screen.queryByTestId("polar-hadith-meaning")).toBeNull();
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
  });

  it("shows only the English meaning when the Arabic locators are not in the row", async () => {
    mockEnsureHadithItem.mockResolvedValue(row({ arabic: "نص آخر" }));
    await renderWithTheme(<PolarHadithCard />);

    await waitFor(() => expect(screen.getByTestId("polar-hadith-meaning")).toBeTruthy());
    expect(screen.getByTestId("polar-hadith-meaning").props.children).toBe(
      "… A question was asked? He said: you must make an estimate of it.",
    );
    expect(screen.queryByTestId("polar-hadith-arabic")).toBeNull();
    // The UI is English, so the meaning needs no "English meaning" label.
    expect(screen.queryByText("English meaning")).toBeNull();
  });

  it("says the passage is unavailable and opens the hadith by number when the row is missing", async () => {
    mockEnsureHadithItem.mockResolvedValue(undefined);
    await renderWithTheme(<PolarHadithCard />);

    await waitFor(() => expect(screen.getByText(UNAVAILABLE)).toBeTruthy());
    expect(screen.queryByTestId("polar-hadith-arabic")).toBeNull();
    expect(screen.queryByTestId("polar-hadith-meaning")).toBeNull();
    expect(screen.getByText("Sahih Muslim 2937, the Book of Tribulations")).toBeTruthy();

    await fireEvent.press(screen.getByText("Read the full hadith"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/hadith/[collection]",
      params: { collection: "muslim", q: "7373" },
    });
  });

  it("opens the collection with an empty search when the corpus id carries no number", async () => {
    mockHadithId = "muslim";
    mockEnsureHadithItem.mockResolvedValue(null);
    await renderWithTheme(<PolarHadithCard />);

    await waitFor(() => expect(screen.getByText(UNAVAILABLE)).toBeTruthy());
    expect(mockEnsureHadithItem).toHaveBeenCalledWith("muslim");
    await fireEvent.press(screen.getByText("Read the full hadith"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/hadith/[collection]",
      params: { collection: "muslim", q: "" },
    });
  });

  it("offers a retry when the collection fails to load, and loads again on press", async () => {
    mockEnsureHadithItem.mockRejectedValueOnce(new Error("disk read failed"));
    await renderWithTheme(<PolarHadithCard />);

    await waitFor(() => expect(screen.getByText("Try again")).toBeTruthy());
    expect(screen.queryByTestId("polar-hadith-card")).toBeNull();

    await fireEvent.press(screen.getByText("Try again"));
    await waitFor(() => expect(screen.getByTestId("polar-hadith-arabic")).toBeTruthy());
    expect(mockEnsureHadithItem).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Try again")).toBeNull();
  });

  describe("a load that settles after the card is gone", () => {
    let consoleError: jest.SpyInstance;
    beforeEach(() => {
      consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => consoleError.mockRestore());

    it.each([
      ["arrives", (load: ReturnType<typeof deferred<HadithItem>>) => load.resolve(row())],
      ["fails", (load: ReturnType<typeof deferred<HadithItem>>) => load.reject(new Error("late"))],
    ])("is dropped when it %s", async (_name, settle) => {
      const load = deferred<HadithItem>();
      mockEnsureHadithItem.mockReturnValue(load.promise);
      const { unmount } = await renderWithTheme(<PolarHadithCard />);
      await unmount();

      await act(async () => settle(load));
      expect(mockEnsureHadithItem).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("polar-hadith-card")).toBeNull();
      expect(screen.queryByText("Try again")).toBeNull();
      expect(consoleError).not.toHaveBeenCalled();
    });
  });
});
