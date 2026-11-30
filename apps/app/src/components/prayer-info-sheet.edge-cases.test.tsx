import { screen } from "@testing-library/react-native";

import { PrayerInfoSheet } from "@/components/prayer-info-sheet";
import { ensureHadithItem } from "@/lib/prayer-info";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
// An entry without references (the bundled catalog has none today, but the sheet
// must not render an empty "References" section if one is added).
jest.mock("@/lib/prayer-info", () => {
  const actual = jest.requireActual("@/lib/prayer-info");
  return {
    ...actual,
    ensureHadithItem: jest.fn(),
    PRAYER_INFO: { ...actual.PRAYER_INFO, fajr: { ...actual.PRAYER_INFO.fajr, refs: [] } },
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
});

describe("PrayerInfoSheet without references", () => {
  it("omits the references section and loads no hadith", async () => {
    await renderWithTheme(<PrayerInfoSheet visible prayerId="fajr" onClose={jest.fn()} />);

    expect(screen.getByText("About")).toBeTruthy();
    expect(screen.getByText("Benefits")).toBeTruthy();
    expect(screen.queryByText("References")).toBeNull();
    expect(screen.queryByText("View full hadith")).toBeNull();
    expect(ensureHadithItem).not.toHaveBeenCalled();
  });
});
