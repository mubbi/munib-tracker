import { fireEvent, screen } from "@testing-library/react-native";

import DiscoverKhatmsScreen, {
  generateMetadata as discoverMetadata,
} from "@/app/khatm-groups/discover";
import KhatmGroupsScreen from "@/app/khatm-groups/index";
import i18n from "@/i18n";
import { browsePublicKhatms, listCircles } from "@/lib/circles/api";
import { makePublicKhatm } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithQueryClient } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/auth/social-login-buttons", () => ({ SocialLoginButtons: () => null }));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  browsePublicKhatms: jest.fn(),
  listCircles: jest.fn(),
}));

const t = (key: string) => i18n.t(key);
const signIn = () =>
  setMockAuth({
    session: { accessToken: "tok", userId: "u-1" },
    isAuthenticated: true,
    isGuest: false,
  });

beforeEach(() => {
  resetAuthMock();
  resetExpoRouterMock();
  jest.mocked(listCircles).mockReset().mockResolvedValue([]);
  jest
    .mocked(browsePublicKhatms)
    .mockReset()
    .mockResolvedValue({ items: [makePublicKhatm()], nextPage: null });
});

describe("/khatm-groups/discover (D90)", () => {
  it("lists public khatms for a signed-in account", async () => {
    signIn();
    await renderWithQueryClient(<DiscoverKhatmsScreen />);
    expect(screen.getByText(t("khatmGroups.browse.title"))).toBeTruthy();
    expect(await screen.findByText("Ramadan khatm")).toBeTruthy();
  });

  it("goes back to My groups", async () => {
    signIn();
    await renderWithQueryClient(<DiscoverKhatmsScreen />);
    await screen.findByText("Ramadan khatm");
    await fireEvent.press(screen.getByLabelText(t("common.goBack")));
    expect(mockRouter.replace).toHaveBeenCalledWith("/khatm-groups");
  });

  it("exports its web <head> from the SEO registry", () => {
    expect(discoverMetadata).toEqual(expect.any(Function));
  });
});

describe("/khatm-groups browse entry (D90)", () => {
  const onPlatform = usePlatformSwitch();

  it("opens the public list", async () => {
    signIn();
    await renderWithQueryClient(<KhatmGroupsScreen />);
    await fireEvent.press(await screen.findByText(t("khatmGroups.browse.entry")));
    expect(mockRouter.push).toHaveBeenCalledWith("/khatm-groups/discover");
  });

  it("is hidden on TV", async () => {
    signIn();
    onPlatform({ isTV: true });
    await renderWithQueryClient(<KhatmGroupsScreen />);
    await screen.findByText(t("khatmGroups.list.emptyTitle"));
    expect(screen.queryByText(t("khatmGroups.browse.entry"))).toBeNull();
  });
});
