import { ApiError } from "@munib-tracker/api-client";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import OpenCircleScreen from "@/app/circles/open";
import { FamilyDashboard } from "@/components/circles/family/family-dashboard";
import { KhatmGroupView } from "@/components/circles/khatm/khatm-group-view";
import { CircleDetailError } from "@/components/circles/membership-states";
import { PartnerCircleView } from "@/components/circles/partner/partner-circle-view";
import i18n from "@/i18n";
import {
  type CircleSummary,
  getCircle,
  listKhatms,
  listNudges,
  listSignals,
} from "@/lib/circles/api";
import { circleKeys } from "@/lib/circles/hooks";
import { makeCircleDetail } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import {
  mockRouter,
  resetExpoRouterMock,
  setMockSearchParams,
} from "@/test-support/mocks/expo-router";
import { resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  getCircle: jest.fn(),
  listSignals: jest.fn(async () => []),
  listNudges: jest.fn(async () => []),
  listKhatms: jest.fn(),
  getKhatm: jest.fn(),
}));
// Partner screen dependencies that read device stores / timers.
jest.mock("@/components/circles/partner/use-isha-today", () => ({
  useIshaToday: () => ({ now: new Date(2026, 10, 30, 20), isha: new Date(2026, 10, 30, 18) }),
}));
jest.mock("@/lib/circles/partner-goal-store", () => ({
  setPartnerGoal: jest.fn(async () => {}),
  useEnsurePartnerGoalsLoaded: () => true,
  usePartnerGoal: () => null,
}));
jest.mock("@/stores/tracker-store", () => ({
  useDayExcused: () => null,
  useTodayPrayers: () => ({ status: {}, notes: {} }),
}));
jest.mock("@/components/quran/quran-recite-launcher", () => ({
  useReciteAlongLauncher: () => ({ available: false, launch: jest.fn(), sheet: null }),
}));

const t = (key: string) => i18n.t(key);

const notAMember = () =>
  new ApiError("Circle not found", 404, {
    statusCode: 404,
    message: "Circle not found",
    error: "Not Found",
    code: "NOT_A_MEMBER",
  });

const SUMMARY: CircleSummary = {
  id: "c-1",
  type: "family",
  name: "Our family",
  myRole: "parent",
  myMemberId: "m-me",
  memberCount: 3,
  masjidOsmRef: null,
  createdAt: "2026-11-01T10:00:00.000Z",
};

beforeEach(() => {
  resetAuthMock();
  setMockAuth({ session: { accessToken: "tok", userId: "u-1" }, isGuest: false });
  resetToastMock();
  resetExpoRouterMock();
  jest.mocked(getCircle).mockReset();
  jest.mocked(listKhatms).mockReset().mockRejectedValue(notAMember());
  jest.mocked(listSignals).mockClear();
  jest.mocked(listNudges).mockClear();
});

async function renderWithCache(ui: React.ReactElement, cachedList?: CircleSummary[]) {
  const { client, QueryWrapper } = createQueryWrapper();
  if (cachedList) {
    // No observer holds the list here: keep it cached for the assertions (wrapper gcTime is 0).
    client.setQueryDefaults(circleKeys.list("u-1"), { gcTime: Number.POSITIVE_INFINITY });
    client.setQueryData(circleKeys.list("u-1"), cachedList);
  }
  await renderWithTheme(<QueryWrapper>{ui}</QueryWrapper>);
  return client;
}

describe("you're no longer in this circle", () => {
  it.each([
    ["family", () => <FamilyDashboard circleId="c-1" />],
    ["partner", () => <PartnerCircleView circleId="c-1" onLeft={jest.fn()} />],
    ["group khatm", () => <KhatmGroupView circleId="c-1" onLeft={jest.fn()} />],
  ])("shows on the %s screen for a former member", async (_name, ui) => {
    jest.mocked(getCircle).mockRejectedValue(notAMember());
    await renderWithCache(ui());
    expect(await screen.findByText(t("circles.removed.title"))).toBeTruthy();
    expect(screen.queryByText(t("circles.common.retry"))).toBeNull();
  });

  it("goes back to the circles list and drops the circle from the cached list", async () => {
    jest.mocked(getCircle).mockRejectedValue(notAMember());
    const other = { ...SUMMARY, id: "c-2", name: "Partner" };
    const client = await renderWithCache(<FamilyDashboard circleId="c-1" />, [SUMMARY, other]);
    await fireEvent.press(await screen.findByText(t("circles.removed.back")));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/circles");
    expect(client.getQueryData<CircleSummary[]>(circleKeys.list("u-1"))).toEqual([other]);
  });
});

describe("/circles/open (membership pushes without a circle type)", () => {
  it("replaces itself with the circle's own screen", async () => {
    setMockSearchParams({ circleId: "c-1" });
    jest
      .mocked(getCircle)
      .mockResolvedValue(makeCircleDetail({ id: "c-1", type: "partner", members: [] }));
    await renderWithCache(<OpenCircleScreen />);
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({
        pathname: "/partner",
        params: { circleId: "c-1" },
      }),
    );
  });

  it("says you're no longer in it for a former member", async () => {
    setMockSearchParams({ circleId: "c-1" });
    jest.mocked(getCircle).mockRejectedValue(notAMember());
    await renderWithCache(<OpenCircleScreen />);
    expect(await screen.findByText(t("circles.removed.title"))).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("CircleDetailError", () => {
  const plain404 = () => new ApiError("Circle not found", 404, { statusCode: 404 });

  it("treats a plain 404 on a circle this device had listed as removed (retention purge)", async () => {
    await renderWithCache(
      <CircleDetailError circleId="c-1" error={plain404()} onRetry={jest.fn()} />,
      [SUMMARY],
    );
    expect(screen.getByText(t("circles.removed.title"))).toBeTruthy();
  });

  it("treats a plain 404 after the detail had loaded as removed", async () => {
    await renderWithCache(
      <CircleDetailError circleId="c-9" error={plain404()} hadData onRetry={jest.fn()} />,
    );
    expect(screen.getByText(t("circles.removed.title"))).toBeTruthy();
  });

  it("keeps a never-member's plain 404 and other failures retryable", async () => {
    const onRetry = jest.fn();
    await renderWithCache(
      <CircleDetailError circleId="c-9" error={plain404()} onRetry={onRetry} />,
      [SUMMARY],
    );
    expect(screen.queryByText(t("circles.removed.title"))).toBeNull();
    await fireEvent.press(screen.getByText(t("circles.common.retry")));
    expect(onRetry).toHaveBeenCalled();
  });

  it("decides membership from the circle read only when told to", async () => {
    await renderWithCache(
      <CircleDetailError
        circleId="c-1"
        error={plain404()}
        membershipError={null}
        onRetry={jest.fn()}
      />,
      [SUMMARY],
    );
    expect(screen.queryByText(t("circles.removed.title"))).toBeNull();
  });
});
