import { screen } from "@testing-library/react-native";

import MasjidDetailScreen from "@/app/masjids/[osmType]/[osmId]";
import MasjidsScreen from "@/app/masjids/index";
import i18n from "@/i18n";
import { setMockSearchParams } from "@/test-support/mocks/expo-router";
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

beforeEach(() => {
  resetRemoteConfig();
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
});
