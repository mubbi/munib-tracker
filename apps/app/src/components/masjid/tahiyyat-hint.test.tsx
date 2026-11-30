import type { IqamahTimetable } from "@munib-tracker/shared/masjid";
import { screen } from "@testing-library/react-native";

import { TahiyyatHint } from "@/components/masjid/tahiyyat-hint";
import { renderWithTheme } from "@/test-support/render";

const mockHome: { current: { name: string } | null } = { current: null };
const mockTimetable: { current: IqamahTimetable | null } = { current: null };
const mockEnsureLoaded = jest.fn(async () => undefined);

jest.mock("@/lib/masjid", () => ({
  ...jest.requireActual("@/lib/masjid"),
  ensureHomeMasjidLoaded: () => mockEnsureLoaded(),
  useHomeMasjid: () => mockHome.current,
  useHomeIqamahTimetable: () => mockTimetable.current,
}));

// 2026-11-30 (Monday) 12:00 UTC.
jest.mock("@/hooks/use-now", () => ({ useNow: () => new Date(Date.UTC(2026, 10, 30, 12, 0)) }));

jest.mock("@/stores/location-store", () => ({
  ...jest.requireActual("@/stores/location-store"),
  useLocation: () => ({ timeZone: "UTC" }),
}));

jest.mock("@/components/hadith/hadith-excerpt-card", () => ({
  HadithExcerptCard: ({ hadithId }: { hadithId: string }) => {
    const { Text } = require("react-native");
    return <Text>{`hadith ${hadithId}`}</Text>;
  },
}));

jest.mock("@/components/fiqh/madhhab-note", () => ({
  MadhhabNote: ({ id }: { id: string }) => {
    const { Text } = require("react-native");
    return <Text>{`note ${id}`}</Text>;
  },
}));

beforeEach(() => {
  mockHome.current = null;
  mockTimetable.current = null;
  mockEnsureLoaded.mockClear();
});

describe("TahiyyatHint", () => {
  it("shows the hint, evidence and madhhab note without a home masjid", async () => {
    await renderWithTheme(<TahiyyatHint />);
    expect(screen.getByText("Entering the masjid")).toBeTruthy();
    expect(screen.getByText("hadith bukhari:444")).toBeTruthy();
    expect(screen.getByText("note masjid.tahiyyat")).toBeTruthy();
    expect(screen.queryByText(/Next iqamah at your masjid/)).toBeNull();
    expect(mockEnsureLoaded).not.toHaveBeenCalled();
  });

  it("loads the home masjid and names the next iqamah within 12 hours", async () => {
    mockHome.current = { name: "East Masjid" };
    mockTimetable.current = { daily: { asr: "14:30" }, source: { id: "private" } };
    await renderWithTheme(<TahiyyatHint />);
    expect(mockEnsureLoaded).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Next iqamah at your masjid: Asr at 14:30\./)).toBeTruthy();
  });

  it("stays quiet when loading the home masjid fails", async () => {
    mockHome.current = { name: "East Masjid" };
    mockEnsureLoaded.mockRejectedValueOnce(new Error("storage"));
    await renderWithTheme(<TahiyyatHint />);
    expect(mockEnsureLoaded).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Entering the masjid")).toBeTruthy();
  });
});
