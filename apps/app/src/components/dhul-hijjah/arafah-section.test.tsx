import { act, fireEvent, screen } from "@testing-library/react-native";

import { ArafahSection } from "@/components/dhul-hijjah/arafah-section";
import i18n from "@/i18n";
import { dhulHijjahDate } from "@/lib/dhul-hijjah";
import { computeLocationPrayerTimes } from "@/lib/location";
import { locationStore } from "@/stores/location-store";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { DHUL_HIJJAH_1448 as DH, noonOf } from "@/test-support/fixtures/seasonal";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const initialLocation = locationStore.getState().location;
const LONDON = buildStoredLocation({ timeZone: "Europe/London" });
/** The Arafah Salah times the section uses (after the location — and so the Hijri observer — is set). */
const arafahTimes = () => computeLocationPrayerTimes(LONDON, noonOf(dhulHijjahDate(DH.year, 9)));
const MIN = 60_000;

const liveLeftText = (minutes: number) => i18n.t("dhulHijjah.arafah.liveLeft", { number: minutes });

beforeEach(() => {
  resetExpoRouterMock();
  locationStore.setState({ location: LONDON });
});
afterEach(async () => {
  jest.useRealTimers();
  locationStore.setState({ location: initialLocation });
  await resetPreferences();
});

describe("ArafahSection", () => {
  it("offers the fast and the real Asr → Maghrib window, and opens the saved duas", async () => {
    await renderWithTheme(<ArafahSection year={DH.year} isToday={false} />);
    expect(screen.getByText(i18n.t("dhulHijjah.arafah.fastTitle"))).toBeTruthy();
    expect(screen.getByText(i18n.t("dhulHijjah.arafah.fastBody"))).toBeTruthy();
    expect(screen.getByText(/^Your dua window: Asr .+ → Maghrib .+$/)).toBeTruthy();
    expect(screen.queryByText(/min left$/)).toBeNull();
    await fireEvent.press(screen.getByText(i18n.t("dhulHijjah.arafah.myDuas")));
    expect(mockRouter.push).toHaveBeenCalledWith("/dua/favorites");
  });

  it("asks for a location when only the default one is known", async () => {
    locationStore.setState({ location: buildStoredLocation({ source: "default" }) });
    await renderWithTheme(<ArafahSection year={DH.year} isToday={false} />);
    expect(screen.getByText(i18n.t("dhulHijjah.arafah.duaWindowNoLocation"))).toBeTruthy();
  });

  it("shows this year's pilgrim the pilgrim note instead of the fast", async () => {
    await renderWithTheme(<ArafahSection year={DH.year} isToday={false} />);
    await setPreferences({
      voluntaryFasting: {
        enabledKinds: [],
        intentReminderTime: "21:00",
        suhoorAlarm: false,
        isPilgrimThisYear: true,
        pilgrimHijriYear: DH.year,
      },
    });
    expect(screen.getByText(i18n.t("dhulHijjah.arafah.pilgrimTitle"))).toBeTruthy();
    expect(screen.getByText(i18n.t("voluntaryFasting.reason.pilgrimArafah"))).toBeTruthy();
    expect(screen.queryByText(i18n.t("dhulHijjah.arafah.fastTitle"))).toBeNull();
  });

  it("counts down the minutes left inside the window on the day", async () => {
    jest.useFakeTimers({ now: new Date(arafahTimes().maghrib.getTime() - 45 * MIN) });
    await renderWithTheme(<ArafahSection year={DH.year} isToday />);
    expect(screen.getByText(liveLeftText(45))).toBeTruthy();

    // The clock ticks every 30 s: one minute later, 44 are left.
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(screen.getByText(liveLeftText(44))).toBeTruthy();
  });

  it("shows no countdown before Asr or after Maghrib on the day", async () => {
    const times = arafahTimes();
    jest.useFakeTimers({ now: new Date(times.asr.getTime() - MIN) });
    const view = await renderWithTheme(<ArafahSection year={DH.year} isToday />);
    expect(screen.queryByText(/min left$/)).toBeNull();
    await view.unmount();

    jest.setSystemTime(new Date(times.maghrib.getTime() + MIN));
    await renderWithTheme(<ArafahSection year={DH.year} isToday />);
    expect(screen.queryByText(/min left$/)).toBeNull();
  });
});
