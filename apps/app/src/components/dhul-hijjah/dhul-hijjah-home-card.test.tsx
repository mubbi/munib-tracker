import { act, fireEvent, renderHook, screen } from "@testing-library/react-native";

import {
  DhulHijjahHomeCard,
  phaseHeadline,
  useShowDhulHijjahCard,
} from "@/components/dhul-hijjah/dhul-hijjah-home-card";
import { type DhulHijjahSeason, useDhulHijjahSeason } from "@/hooks/use-dhul-hijjah-season";
import i18n from "@/i18n";
import { gregorianToHijri } from "@/lib/hijri";
import { dhulHijjahStore } from "@/stores/dhul-hijjah-store";
import {
  buildDhulHijjahState,
  DHUL_HIJJAH_1448 as DH,
  noonOf,
} from "@/test-support/fixtures/seasonal";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/hooks/use-dhul-hijjah-season", () => ({ useDhulHijjahSeason: jest.fn() }));

const mockedSeason = useDhulHijjahSeason as jest.Mock;
const t = i18n.t.bind(i18n) as unknown as Parameters<typeof phaseHeadline>[0];

function buildSeason(today: string, overrides: Partial<DhulHijjahSeason> = {}): DhulHijjahSeason {
  return {
    today,
    hijri: gregorianToHijri(noonOf(today)),
    phase: null,
    year: DH.year,
    dayOfTen: null,
    salahRules: null,
    udhiyahRules: null,
    slots: [],
    ...overrides,
  };
}

beforeEach(async () => {
  resetExpoRouterMock();
  await act(async () => {
    dhulHijjahStore.setState({ years: {}, isReady: true });
  });
});
afterEach(() => {
  jest.useRealTimers();
});

describe("phaseHeadline", () => {
  it("counts the days until the ten begin", () => {
    expect(phaseHeadline(t, buildSeason(DH.teaserFrom, { phase: "teaser" }))).toBe(
      "The ten days begin in 5 days",
    );
  });

  it("never counts down below one day", () => {
    expect(phaseHeadline(t, buildSeason(DH.start, { phase: "teaser" }))).toBe(
      i18n.t("dhulHijjah.phase.teaser", { number: 1 }),
    );
  });

  it.each([
    [{ phase: "ten", dayOfTen: 4 }, "Day 4 of the ten"],
    [{ phase: "ten", dayOfTen: null }, "Day 1 of the ten"],
    [{ phase: "arafah" }, "The Day of Arafah"],
    [{ phase: "eid" }, "Eid al-Adha"],
    [{ phase: null }, "Dhul-Hijjah"],
  ] as const)("%o → %s", (overrides, text) => {
    expect(phaseHeadline(t, buildSeason(DH.start, overrides))).toBe(text);
  });

  it("names the Hijri day during Tashriq", () => {
    expect(phaseHeadline(t, buildSeason("2027-05-17", { phase: "tashriq" }))).toBe(
      "Day of Tashriq (11 Dhul-Hijjah)",
    );
  });
});

describe("useShowDhulHijjahCard", () => {
  it.each([
    [null, false],
    ["ten", true],
  ] as const)("phase %s → %s", async (phase, shown) => {
    mockedSeason.mockReturnValue(buildSeason(DH.start, { phase }));
    const { result } = await renderHook(() => useShowDhulHijjahCard());
    expect(result.current).toBe(shown);
  });
});

describe("DhulHijjahHomeCard", () => {
  it("renders nothing outside the season", async () => {
    mockedSeason.mockReturnValue(buildSeason(DH.start, { phase: null }));
    await renderWithTheme(<DhulHijjahHomeCard />);
    expect(screen.queryByText(i18n.t("dhulHijjah.open"))).toBeNull();
  });

  it("shows the phase headline and hint, and opens the dashboard", async () => {
    mockedSeason.mockReturnValue(buildSeason(DH.eid, { phase: "eid" }));
    await renderWithTheme(<DhulHijjahHomeCard />);
    expect(screen.getByText("Eid al-Adha")).toBeTruthy();
    expect(screen.getByText(i18n.t("dhulHijjah.homeHint.eid"))).toBeTruthy();
    expect(screen.queryByText(i18n.t("dhulHijjah.hairNails.pill"))).toBeNull();
    await fireEvent.press(screen.getByText(i18n.t("dhulHijjah.open")));
    expect(mockRouter.push).toHaveBeenCalledWith("/dhul-hijjah");
  });

  it("shows the hair & nails pill while an udhiyah intention is active", async () => {
    jest.useFakeTimers({ now: noonOf("2027-05-09"), advanceTimers: true });
    await act(async () => {
      dhulHijjahStore.setState({
        years: {
          [String(DH.year)]: buildDhulHijjahState({
            intendsUdhiyah: { since: "2027-05-07T00:00:00.000Z" },
          }),
        },
      });
    });
    mockedSeason.mockReturnValue(buildSeason("2027-05-09", { phase: "ten", dayOfTen: 3 }));
    await renderWithTheme(<DhulHijjahHomeCard />);
    expect(screen.getByText("Day 3 of the ten")).toBeTruthy();
    expect(screen.getByText(i18n.t("dhulHijjah.hairNails.pill"))).toBeTruthy();
  });
});
