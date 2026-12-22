import { ApiError } from "@munib-tracker/api-client";
import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";

import { PublicKhatmBrowser } from "@/components/circles/khatm/public-khatm-browser";
import i18n from "@/i18n";
import { browsePublicKhatms, cancelJoinRequest, joinPublicKhatm } from "@/lib/circles/api";
import { makePublicKhatm } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { usePlatformSwitch } from "@/test-support/platform";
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
jest.mock("@/components/auth/social-login-buttons", () => ({ SocialLoginButtons: () => null }));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  browsePublicKhatms: jest.fn(),
  joinPublicKhatm: jest.fn(),
  cancelJoinRequest: jest.fn(),
}));

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);
const browse = jest.mocked(browsePublicKhatms);
const join = jest.mocked(joinPublicKhatm);

beforeEach(() => {
  resetAuthMock();
  setMockAuth({
    session: { accessToken: "tok", userId: "u-1" },
    isAuthenticated: true,
    isGuest: false,
  });
  resetToastMock();
  resetExpoRouterMock();
  browse.mockReset().mockResolvedValue({ items: [makePublicKhatm()], nextPage: null });
  join.mockReset().mockResolvedValue("joined");
  jest.mocked(cancelJoinRequest).mockReset().mockResolvedValue(undefined);
});

async function renderBrowser() {
  const { QueryWrapper } = createQueryWrapper();
  await renderWithTheme(
    <QueryWrapper>
      <PublicKhatmBrowser />
    </QueryWrapper>,
  );
}

const card = (circleId = "c-pub") => within(screen.getByTestId(`public-khatm-${circleId}`));

describe("PublicKhatmBrowser access", () => {
  it("asks a guest to sign in and never calls the server", async () => {
    setMockAuth({ isAuthenticated: false, isGuest: true });
    await renderBrowser();
    expect(screen.getByText(t("khatmGroups.browse.signInTitle"))).toBeTruthy();
    expect(screen.getByText(t("khatmGroups.browse.signInBody"))).toBeTruthy();
    expect(browse).not.toHaveBeenCalled();
  });

  it("waits for a session before showing anything", async () => {
    setMockAuth({ session: null, isAuthenticated: false });
    await renderBrowser();
    expect(screen.getByText(t("circles.session.title"))).toBeTruthy();
    expect(screen.queryByLabelText(t("khatmGroups.browse.searchLabel"))).toBeNull();
    expect(browse).not.toHaveBeenCalled();
  });
});

describe("PublicKhatmBrowser list", () => {
  it("shows what each khatm is and how far along it is, never member names", async () => {
    await renderBrowser();
    expect(await screen.findByText("Ramadan khatm")).toBeTruthy();
    expect(
      screen.getByText(`Masjid Noor readers · ${t("khatmGroups.browse.members", { count: 4 })}`),
    ).toBeTruthy();
    expect(
      screen.getByText(t("khatmGroups.intentionLine", { intention: "For our parents" })),
    ).toBeTruthy();
    expect(screen.getByText(t("khatmGroups.progress", { done: 6, total: 30 }))).toBeTruthy();
  });

  it("searches by the typed text", async () => {
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    await fireEvent.changeText(
      screen.getByLabelText(t("khatmGroups.browse.searchLabel")),
      "  noor ",
    );
    await waitFor(() => expect(browse).toHaveBeenCalledWith("tok", { q: "noor", page: 0 }));
  });

  it("caps the search text at the server's limit", async () => {
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    const field = screen.getByLabelText(t("khatmGroups.browse.searchLabel"));
    await fireEvent.changeText(field, "a".repeat(CIRCLE_LIMITS.publicKhatmQueryMaxLength + 20));
    expect(field.props.value).toHaveLength(CIRCLE_LIMITS.publicKhatmQueryMaxLength);
  });

  it("shows an empty progress bar for a khatm with no parts yet", async () => {
    browse.mockResolvedValue({
      items: [makePublicKhatm({ partCount: 0, doneCount: 0 })],
      nextPage: null,
    });
    await renderBrowser();
    expect(await screen.findByText(t("khatmGroups.progress", { done: 0, total: 0 }))).toBeTruthy();
  });

  it("says when there are no public khatms yet", async () => {
    browse.mockResolvedValue({ items: [], nextPage: null });
    await renderBrowser();
    expect(await screen.findByText(t("khatmGroups.browse.empty"))).toBeTruthy();
  });

  it("says when a search finds nothing", async () => {
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    browse.mockResolvedValue({ items: [], nextPage: null });
    await fireEvent.changeText(screen.getByLabelText(t("khatmGroups.browse.searchLabel")), "zzz");
    expect(await screen.findByText(t("khatmGroups.browse.emptySearch"))).toBeTruthy();
  });

  it("loads more pages on request", async () => {
    browse
      .mockResolvedValueOnce({ items: [makePublicKhatm()], nextPage: 1 })
      .mockResolvedValueOnce({
        items: [makePublicKhatm({ circleId: "c-2", title: "Second khatm" })],
        nextPage: null,
      });
    await renderBrowser();
    await fireEvent.press(await screen.findByText(t("khatmGroups.browse.loadMore")));
    expect(await screen.findByText("Second khatm")).toBeTruthy();
    expect(browse).toHaveBeenLastCalledWith("tok", { q: "", page: 1 });
    expect(screen.queryByText(t("khatmGroups.browse.loadMore"))).toBeNull();
  });

  it("offers a retry when the list can't load", async () => {
    browse.mockRejectedValueOnce(new ApiError("bad", 400));
    await renderBrowser();
    expect(await screen.findByText(t("khatmGroups.browse.loadError"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("circles.common.retry")));
    expect(await screen.findByText("Ramadan khatm")).toBeTruthy();
  });
});

describe("PublicKhatmBrowser joining", () => {
  const onPlatform = usePlatformSwitch();

  it("joins an instant group with the chosen name and opens it", async () => {
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    await fireEvent.press(card().getByText(t("khatmGroups.browse.join")));
    expect(
      screen.getByText(t("khatmGroups.browse.joinSheetTitle", { name: "Masjid Noor readers" })),
    ).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(t("circleMembership.nameLabel")), " Umar ");
    const buttons = screen.getAllByText(t("khatmGroups.browse.join"));
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(join).toHaveBeenCalledWith("tok", "c-pub", { displayName: "Umar" }));
    expect(mockToast.success).toHaveBeenCalledWith(t("khatmGroups.browse.joined"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/khatm-groups/[id]",
      params: { id: "c-pub", khatmId: "k-pub" },
    });
  });

  it("asks to join an approval group and stays on the list", async () => {
    browse.mockResolvedValue({
      items: [makePublicKhatm({ joinMode: "approval" })],
      nextPage: null,
    });
    join.mockResolvedValue("requested");
    await renderBrowser();
    await screen.findByText(t("khatmGroups.browse.approvalNeeded"));
    await fireEvent.press(card().getByText(t("khatmGroups.browse.ask")));
    const buttons = screen.getAllByText(t("khatmGroups.browse.ask"));
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(join).toHaveBeenCalledWith("tok", "c-pub", {}));
    expect(mockToast.success).toHaveBeenCalledWith(t("khatmGroups.browse.requestSent"));
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("explains a failed join", async () => {
    join.mockRejectedValue(new ApiError("full", 409));
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    await fireEvent.press(card().getByText(t("khatmGroups.browse.join")));
    const buttons = screen.getAllByText(t("khatmGroups.browse.join"));
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(t("khatmGroups.browse.joinError")),
    );
  });

  it("explains an offline join with the connection message, not the join error", async () => {
    join.mockRejectedValue(new ApiError("offline", 0));
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    await fireEvent.press(card().getByText(t("khatmGroups.browse.join")));
    const buttons = screen.getAllByText(t("khatmGroups.browse.join"));
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(t("uiFeedback.needsInternet")),
    );
  });

  it("joins from the keyboard's done key", async () => {
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    await fireEvent.press(card().getByText(t("khatmGroups.browse.join")));
    const name = screen.getByLabelText(t("circleMembership.nameLabel"));
    await fireEvent.changeText(name, "Umar");
    await fireEvent(name, "submitEditing");
    await waitFor(() => expect(join).toHaveBeenCalledWith("tok", "c-pub", { displayName: "Umar" }));
  });

  it("closes the join sheet on Cancel without joining", async () => {
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    await fireEvent.press(card().getByText(t("khatmGroups.browse.join")));
    await fireEvent.press(screen.getByText(t("common.cancel")));
    expect(
      screen.queryByText(t("khatmGroups.browse.joinSheetTitle", { name: "Masjid Noor readers" })),
    ).toBeNull();
    expect(join).not.toHaveBeenCalled();
  });

  it("withdraws a request I sent", async () => {
    browse.mockResolvedValue({
      items: [makePublicKhatm({ joinMode: "approval", myState: "requested" })],
      nextPage: null,
    });
    await renderBrowser();
    expect(await screen.findByText(t("khatmGroups.browse.requested"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("khatmGroups.browse.withdraw")));
    await waitFor(() => expect(cancelJoinRequest).toHaveBeenCalledWith("tok", "c-pub"));
    expect(mockToast.success).toHaveBeenCalledWith(t("khatmGroups.browse.withdrawn"));
  });

  it("keeps the request when withdrawing fails", async () => {
    browse.mockResolvedValue({
      items: [makePublicKhatm({ joinMode: "approval", myState: "requested" })],
      nextPage: null,
    });
    jest.mocked(cancelJoinRequest).mockRejectedValue(new ApiError("down", 503));
    await renderBrowser();
    await fireEvent.press(await screen.findByText(t("khatmGroups.browse.withdraw")));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t("uiFeedback.serverError")));
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(screen.getByText(t("khatmGroups.browse.requested"))).toBeTruthy();
  });

  it("opens a group I'm already in and says when one is full", async () => {
    browse.mockResolvedValue({
      items: [
        makePublicKhatm({ myState: "member" }),
        makePublicKhatm({ circleId: "c-full", title: "Full khatm", full: true }),
      ],
      nextPage: null,
    });
    await renderBrowser();
    await fireEvent.press(await screen.findByText(t("khatmGroups.browse.open")));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/khatm-groups/[id]",
      params: { id: "c-pub", khatmId: "k-pub" },
    });
    expect(card("c-full").getByText(t("khatmGroups.browse.full"))).toBeTruthy();
    expect(card("c-full").queryByText(t("khatmGroups.browse.join"))).toBeNull();
  });

  it("is read-only on TV", async () => {
    onPlatform({ isTV: true });
    await renderBrowser();
    await screen.findByText("Ramadan khatm");
    expect(screen.queryByText(t("khatmGroups.browse.join"))).toBeNull();
  });
});
