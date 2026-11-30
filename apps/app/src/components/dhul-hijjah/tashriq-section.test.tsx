import { MADHHAB_RULES } from "@munib-tracker/shared/fiqh";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { TashriqSection } from "@/components/dhul-hijjah/tashriq-section";
import type { DhulHijjahSeason } from "@/hooks/use-dhul-hijjah-season";
import i18n from "@/i18n";
import { tashriqKey, tashriqSlots, tashriqSlotsAllViews } from "@/lib/dhul-hijjah";
import { gregorianToHijri } from "@/lib/hijri";
import { dhulHijjahStore } from "@/stores/dhul-hijjah-store";
import { defined } from "@/test-support/assert";
import {
  buildDhulHijjahState,
  DHUL_HIJJAH_1448 as DH,
  noonOf,
} from "@/test-support/fixtures/seasonal";
import { resetPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const HANAFI = MADHHAB_RULES.hanafi;

function buildSeason(overrides: Partial<DhulHijjahSeason> = {}): DhulHijjahSeason {
  return {
    today: DH.eid,
    hijri: gregorianToHijri(noonOf(DH.eid)),
    phase: "eid",
    year: DH.year,
    dayOfTen: null,
    salahRules: HANAFI,
    udhiyahRules: HANAFI,
    slots: tashriqSlots(HANAFI, DH.year),
    ...overrides,
  };
}

const chip = (prayer: string) =>
  screen.getAllByRole("checkbox", {
    name: i18n.t("dhulHijjah.tashriq.after", { prayer: i18n.t(`prayers.${prayer}`) }),
  });

beforeEach(async () => {
  await act(async () => {
    dhulHijjahStore.setState({ years: {}, isReady: true });
  });
});
afterEach(resetPreferences);

describe("TashriqSection", () => {
  it("labels the school's status and groups the 23 Hanafi slots by day", async () => {
    await renderWithTheme(<TashriqSection season={buildSeason()} />);
    expect(screen.getByText(i18n.t("dhulHijjah.tashriq.status.wajib"))).toBeTruthy();
    expect(screen.getByText("0/23")).toBeTruthy();
    for (const day of [9, 10, 11, 12, 13]) {
      expect(screen.getByText(i18n.t("dhulHijjah.tashriq.dayLabel", { day }))).toBeTruthy();
    }
    expect(screen.getAllByRole("checkbox")).toHaveLength(23);
  });

  it("ticks the slots already said and locks slots on future days", async () => {
    await act(async () => {
      dhulHijjahStore.setState({
        years: {
          [String(DH.year)]: buildDhulHijjahState({
            tashriq: { [tashriqKey(DH.arafah, "fajr")]: true },
          }),
        },
      });
    });
    await renderWithTheme(<TashriqSection season={buildSeason()} />);
    expect(screen.getByText("1/23")).toBeTruthy();
    const fajrChips = chip("fajr");
    // 9 Dhul-Hijjah (said), 10 (today), 11–13 (future).
    expect(fajrChips[0]?.props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByText(`✓ ${i18n.t("prayers.fajr")}`)).toBeTruthy();
    expect(fajrChips[1]?.props.accessibilityState).toMatchObject({ disabled: false });
    expect(fajrChips[2]?.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("records a takbir said after a fard", async () => {
    await renderWithTheme(<TashriqSection season={buildSeason()} />);
    await fireEvent.press(defined(chip("dhuhr")[1], "10 Dhul-Hijjah Dhuhr chip"));
    await waitFor(() =>
      expect(dhulHijjahStore.getState().years[String(DH.year)]?.tashriq).toEqual({
        [tashriqKey(DH.eid, "dhuhr")]: true,
      }),
    );
  });

  it("explains that windows differ when no school is chosen", async () => {
    await renderWithTheme(
      <TashriqSection
        season={buildSeason({ salahRules: null, slots: tashriqSlotsAllViews(DH.year) })}
      />,
    );
    expect(screen.getByText(i18n.t("dhulHijjah.tashriq.status.allViews"))).toBeTruthy();
    expect(screen.getByText(i18n.t("dhulHijjah.tashriq.openingAllViews"))).toBeTruthy();
  });

  it("uses the Sunnah status of a school that holds it", async () => {
    const rules = MADHHAB_RULES.shafii;
    await renderWithTheme(
      <TashriqSection
        season={buildSeason({ salahRules: rules, slots: tashriqSlots(rules, DH.year) })}
      />,
    );
    expect(
      screen.getByText(i18n.t(`dhulHijjah.tashriq.status.${rules.takbirTashriq.status}`)),
    ).toBeTruthy();
  });
});
