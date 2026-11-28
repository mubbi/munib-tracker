import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { FamilyDashboard } from "@/components/circles/family/family-dashboard";
import i18n from "@/i18n";
import type { ChildProfile, CircleDetail } from "@/lib/circles/api";
import {
  useChildProfiles,
  useCircle,
  useCircleAction,
  useCircleMutation,
  useCircleSignals,
  useFardStatusLog,
} from "@/lib/circles/hooks";
import { makeChildProfile, makeCircleDetail, makeCircleMember } from "@/test-support/circles";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/circles/hooks", () => ({
  useCircle: jest.fn(),
  useCircleSignals: jest.fn(),
  useChildProfiles: jest.fn(),
  useFardStatusLog: jest.fn(),
  useCircleMutation: jest.fn(),
  useCircleAction: jest.fn(),
}));

const t = (key: string) => i18n.t(key);

type Query<T> = {
  data: T | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: jest.Mock;
};

function query<T>(overrides: Partial<Query<T>> = {}): Query<T> {
  return {
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(async () => {}),
    ...overrides,
  };
}

function apiError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), { name: "ApiError", status });
}

const hooks = {
  circle: jest.mocked(useCircle),
  signals: jest.mocked(useCircleSignals),
  children: jest.mocked(useChildProfiles),
  log: jest.mocked(useFardStatusLog),
  mutation: jest.mocked(useCircleMutation),
  action: jest.mocked(useCircleAction),
};

const toggle = jest.fn(async () => {});
const share = { mutateAsync: jest.fn(async () => {}), isPending: false };
const leaveOrDelete = { mutateAsync: jest.fn(async () => {}), isPending: false };

function familyAs(role: "owner" | "member", overrides: Partial<CircleDetail> = {}): CircleDetail {
  return makeCircleDetail({
    type: "family",
    myRole: role,
    members: [
      makeCircleMember({ memberId: "m-me", isMe: true, role, displayName: "Me" }),
      makeCircleMember({
        memberId: "m-2",
        role: "member",
        shareFardStatus: true,
        displayName: null,
      }),
    ],
    ...overrides,
  });
}

function mockQueries({
  detail = query<CircleDetail>({ data: familyAs("owner") }),
  signals = query({ data: [] }),
  children = query<ChildProfile[]>({ data: [] }),
}: {
  detail?: Query<CircleDetail>;
  signals?: Query<unknown[]>;
  children?: Query<ChildProfile[]>;
} = {}) {
  hooks.circle.mockReturnValue(detail as unknown as ReturnType<typeof useCircle>);
  hooks.signals.mockReturnValue(signals as unknown as ReturnType<typeof useCircleSignals>);
  hooks.children.mockReturnValue(children as unknown as ReturnType<typeof useChildProfiles>);
  return { detail, signals, children };
}

describe("FamilyDashboard", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetExpoRouterMock();
    hooks.log.mockReturnValue({ toggle } as unknown as ReturnType<typeof useFardStatusLog>);
    hooks.mutation.mockReturnValue(share as unknown as ReturnType<typeof useCircleMutation>);
    hooks.action.mockReturnValue(leaveOrDelete as unknown as ReturnType<typeof useCircleAction>);
  });

  it("shows nothing but the loader while the circle loads", async () => {
    mockQueries({ detail: query({ isLoading: true }) });
    await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
    expect(screen.queryByText(t("common.tryAgain"))).toBeNull();
    expect(screen.queryByText(t("family.childrenTitle"))).toBeNull();
  });

  it("explains a failed circle load and retries it", async () => {
    const { detail } = mockQueries({
      detail: query({ isError: true, error: apiError(503) }),
    });
    await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
    expect(screen.getByText(t("uiFeedback.serverError"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("common.tryAgain")));
    expect(detail.refetch).toHaveBeenCalled();
  });

  it("falls back to the offline copy when the circle is simply missing", async () => {
    mockQueries({ detail: query({ data: undefined, error: null }) });
    await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
    expect(screen.getByText(t("circles.common.offline"))).toBeTruthy();
  });

  it("says when today's statuses failed instead of showing empty dots", async () => {
    const { signals } = mockQueries({
      signals: query({ isError: true, error: new TypeError("Failed to fetch") }),
    });
    await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
    expect(screen.getByText(t("uiFeedback.needsInternet"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("common.tryAgain")));
    expect(signals.refetch).toHaveBeenCalled();
    // A sharing adult without a display name gets the generic label.
    expect(screen.getByText(t("family.familyMember"))).toBeTruthy();
  });

  describe("children section (parents)", () => {
    it("shows a loader while children load", async () => {
      mockQueries({ children: query({ isLoading: true }) });
      await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
      expect(screen.getByText(t("family.childrenTitle"))).toBeTruthy();
      expect(screen.queryByText(t("family.noChildren"))).toBeNull();
    });

    it("never reads a failed children load as 'no children yet'", async () => {
      const { children } = mockQueries({
        children: query({ isError: true, error: apiError(500) }),
      });
      await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
      expect(screen.queryByText(t("family.noChildren"))).toBeNull();
      await fireEvent.press(screen.getByText(t("common.tryAgain")));
      expect(children.refetch).toHaveBeenCalled();
    });

    it("shows the empty state and the add / invite actions", async () => {
      mockQueries();
      await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
      expect(screen.getByText(t("family.noChildren"))).toBeTruthy();
      await fireEvent.press(screen.getByText(t("family.addChild")));
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: "/family/add-child",
        params: { circleId: "c-fam" },
      });
      await fireEvent.press(screen.getByText(t("family.invite.cta")));
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: "/family/invite",
        params: { circleId: "c-fam" },
      });
    });

    it("toasts the cause when logging a child's Salah fails", async () => {
      mockQueries({ children: query({ data: [makeChildProfile()] }) });
      toggle.mockRejectedValueOnce(apiError(503));
      await renderWithTheme(<FamilyDashboard circleId="c-fam" />);

      await fireEvent.press(screen.getAllByRole("checkbox")[0]);
      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(t("uiFeedback.serverError")),
      );
      expect(toggle).toHaveBeenCalledWith("child-1", expect.any(String), "fajr");
    });

    it("logs a child's Salah quietly when it succeeds", async () => {
      mockQueries({ children: query({ data: [makeChildProfile()] }) });
      await renderWithTheme(<FamilyDashboard circleId="c-fam" />);
      await fireEvent.press(screen.getAllByRole("checkbox")[0]);
      await waitFor(() => expect(toggle).toHaveBeenCalled());
      expect(mockToast.error).not.toHaveBeenCalled();
    });
  });

  describe("adult member", () => {
    it("toasts a generic action failure when sharing can't be changed", async () => {
      mockQueries({ detail: query({ data: familyAs("member") }) });
      share.mutateAsync.mockRejectedValueOnce(new Error("bug"));
      await renderWithTheme(<FamilyDashboard circleId="c-fam" />);

      expect(screen.queryByText(t("family.childrenTitle"))).toBeNull();
      await fireEvent(screen.getByLabelText(t("family.shareMine")), "valueChange", true);
      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(t("uiFeedback.actionFailed")),
      );
      expect(share.mutateAsync).toHaveBeenCalledWith(true);
    });

    it("leaves the family after confirming", async () => {
      mockQueries({ detail: query({ data: familyAs("member") }) });
      await renderWithTheme(<FamilyDashboard circleId="c-fam" />);

      await fireEvent.press(screen.getByText(t("family.leave")));
      const leaveButtons = await screen.findAllByText(t("family.leave"));
      await fireEvent.press(leaveButtons[leaveButtons.length - 1]);
      await waitFor(() => expect(leaveOrDelete.mutateAsync).toHaveBeenCalled());
      await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/circles"));
    });
  });
});
