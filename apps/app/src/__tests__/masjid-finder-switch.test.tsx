import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, screen } from "@testing-library/react-native";
import MasjidDetailScreen from "@/app/masjids/[osmType]/[osmId]";
import MasjidsScreen from "@/app/masjids/index";
import i18n from "@/i18n";
import {
  mockRouter,
  resetExpoRouterMock,
  setMockSearchParams,
} from "@/test-support/mocks/expo-router";
import { usePlatform } from "@/test-support/platform";
import { resetPreferences, setPersistedPreferences } from "@/test-support/preferences";
import { resetRemoteConfig, setRemoteSwitches } from "@/test-support/remote-config";
import { renderWithTheme } from "@/test-support/render";

const mockFetchMasjidList = jest.fn();
const mockFetchMasjidDetail = jest.fn();

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
// The map is a native WebView; the paused state never mounts it.
jest.mock("@/components/masjid/masjid-map", () => ({ MasjidMap: () => null }));
jest.mock("@/lib/masjid/api", () => ({
  ...jest.requireActual("@/lib/masjid/api"),
  fetchMasjidList: (...args: unknown[]) => mockFetchMasjidList(...args),
  fetchMasjidDetail: (...args: unknown[]) => mockFetchMasjidDetail(...args),
}));

beforeEach(async () => {
  await AsyncStorage.clear();
  resetRemoteConfig();
  resetExpoRouterMock();
  await resetPreferences();
  mockFetchMasjidList.mockReset();
  mockFetchMasjidDetail.mockReset();
  setMockSearchParams({ osmType: "node", osmId: "1" });
});

// D85: ops switched the masjid finder off — a paused state, never a search.
describe("masjid finder kill switch", () => {
  it("shows the paused state on the finder instead of searching", async () => {
    setRemoteSwitches({ masjid_finder: false });
    await renderWithTheme(<MasjidsScreen />);
    expect(screen.getByText(i18n.t("masjids.pausedTitle"))).toBeTruthy();
    expect(screen.getByText(i18n.t("masjids.pausedBody"))).toBeTruthy();
    expect(mockFetchMasjidList).not.toHaveBeenCalled();
  });

  it("shows the paused state on a masjid's detail page without fetching it", async () => {
    setRemoteSwitches({ masjid_finder: false });
    await renderWithTheme(<MasjidDetailScreen />);
    expect(screen.getByText(i18n.t("masjids.pausedTitle"))).toBeTruthy();
    expect(mockFetchMasjidDetail).not.toHaveBeenCalled();
  });

  it("has no next step without a home masjid", async () => {
    setRemoteSwitches({ masjid_finder: false });
    await renderWithTheme(<MasjidsScreen />);
    expect(screen.queryByRole("button", { name: i18n.t("masjids.yourTimes") })).toBeNull();
  });

  describe("with a home masjid", () => {
    beforeEach(async () => {
      setRemoteSwitches({ masjid_finder: false });
      await setPersistedPreferences({
        homeMasjid: { osmType: "node", osmId: "1", lat: 1, lon: 2 },
      });
    });

    it("keeps the way to the user's own iqamah times (where reminders land)", async () => {
      await renderWithTheme(<MasjidsScreen />);
      await fireEvent.press(screen.getByRole("button", { name: i18n.t("masjids.yourTimes") }));
      expect(mockRouter.push).toHaveBeenCalledWith("/masjids/times");
    });

    describe("on TV", () => {
      usePlatform({ isTV: true });

      it("offers no times editor (phone-only)", async () => {
        await renderWithTheme(<MasjidDetailScreen />);
        expect(screen.getByText(i18n.t("masjids.pausedTitle"))).toBeTruthy();
        expect(screen.queryByRole("button", { name: i18n.t("masjids.yourTimes") })).toBeNull();
      });
    });
  });
});
