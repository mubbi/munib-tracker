import { ApiError } from "@munib-tracker/api-client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";

import { CircleManageView } from "@/components/circles/manage/circle-manage-view";
import i18n from "@/i18n";
import {
  type CircleDetail,
  deleteKhatm,
  getCircle,
  type Invite,
  type Khatm,
  listInvites,
  listKhatms,
  removeMember,
  revokeInvite,
  updateCircle,
  updateMemberRole,
} from "@/lib/circles/api";
import { makeCircleDetail, makeCircleMember, makeKhatmDetail } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { setPlatform } from "@/test-support/platform";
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
let mockOnline = true;
jest.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => mockOnline }));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  getCircle: jest.fn(),
  listInvites: jest.fn(),
  listKhatms: jest.fn(),
  updateCircle: jest.fn(),
  updateMemberRole: jest.fn(),
  removeMember: jest.fn(),
  revokeInvite: jest.fn(),
  deleteKhatm: jest.fn(),
}));

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

const ME = makeCircleMember({ memberId: "m-me", isMe: true, role: "owner", displayName: "Me" });
const BILAL = makeCircleMember({ memberId: "m-bilal", role: "member", displayName: "Bilal" });
const SARA = makeCircleMember({ memberId: "m-sara", role: "parent", displayName: "Sara" });
const ALI = makeCircleMember({
  memberId: "child-ali",
  memberKind: "child",
  role: "child",
  displayName: null,
  child: { nickname: "Ali", birthYear: 2018, avatar: null, ageBand: "gentle" },
});

function circle(overrides: Partial<CircleDetail> = {}): CircleDetail {
  return makeCircleDetail({ id: "c-1", name: "Our family", type: "family", ...overrides });
}

const INVITE: Invite = {
  id: "inv-1",
  role: "member",
  maxUses: 1,
  uses: 0,
  expiresAt: "2026-12-07T10:00:00.000Z",
  createdAt: "2026-11-30T10:00:00.000Z",
};

const { parts: _parts, ...KHATM_BASE } = makeKhatmDetail({ id: "k-1", circleId: "c-1" });
const KHATM: Khatm = { ...KHATM_BASE, title: "Ramadan khatm", doneCount: 12 };

beforeEach(() => {
  mockOnline = true;
  resetAuthMock();
  setMockAuth({ session: { accessToken: "tok", userId: "u-1" }, isGuest: false });
  resetToastMock();
  resetExpoRouterMock();
  jest.mocked(getCircle).mockReset();
  jest.mocked(listInvites).mockReset().mockResolvedValue([]);
  jest.mocked(listKhatms).mockReset().mockResolvedValue([]);
  jest.mocked(updateCircle).mockReset();
  jest.mocked(updateMemberRole).mockReset();
  jest.mocked(removeMember).mockReset().mockResolvedValue(undefined);
  jest.mocked(revokeInvite).mockReset().mockResolvedValue(undefined);
  jest.mocked(deleteKhatm).mockReset().mockResolvedValue(undefined);
});

async function renderView(detail: CircleDetail | Error = circle()) {
  if (detail instanceof Error) jest.mocked(getCircle).mockRejectedValue(detail);
  else jest.mocked(getCircle).mockResolvedValue(detail);
  const onBack = jest.fn();
  const { QueryWrapper } = createQueryWrapper();
  await renderWithTheme(
    <QueryWrapper>
      <CircleManageView circleId="c-1" onBack={onBack} />
    </QueryWrapper>,
  );
  return { onBack };
}

const memberRow = (id: string) => within(screen.getByTestId(`manage-member-${id}`));

/** Press the dialog's confirm (the last button with that label — the row has the same label). */
async function confirm(label: string) {
  const buttons = screen.getAllByText(label);
  await fireEvent.press(buttons[buttons.length - 1]);
}

describe("CircleManageView states", () => {
  it("shows a retryable error when the circle can't load", async () => {
    await renderView(new ApiError("bad", 400));
    const retry = await screen.findByText(t("circles.common.retry"));
    jest.mocked(getCircle).mockResolvedValue(circle());
    await fireEvent.press(retry);
    expect(await screen.findByText(t("circles.manage.rename.title"))).toBeTruthy();
  });

  it("says the circle is gone (404: removed or deleted) with a way back", async () => {
    const { onBack } = await renderView(new ApiError("gone", 404));
    await fireEvent.press(await screen.findByText(t("circles.manage.back")));
    expect(screen.getByText(t("circles.manage.goneTitle"))).toBeTruthy();
    expect(onBack).toHaveBeenCalled();
  });

  it("shows the only-managers state to a member who can't manage", async () => {
    await renderView(circle({ type: "khatm_group", myRole: "member" }));
    expect(await screen.findByText(t("circles.manage.notManagerTitle"))).toBeTruthy();
    expect(screen.queryByText(t("circles.manage.rename.title"))).toBeNull();
  });

  it("warns offline and holds every change until a connection returns", async () => {
    mockOnline = false;
    await renderView(circle({ members: [ME, BILAL] }));
    expect(await screen.findByTestId("manage-offline")).toBeTruthy();
    await fireEvent.press(memberRow("m-bilal").getByText(t("circles.manage.members.remove")));
    expect(screen.queryByText(t("circles.manage.members.confirm.removeButton"))).toBeNull();
  });

  it("stays read-only on TV (manage from a phone or the web)", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderView();
      expect(screen.getByText(t("circles.manage.tvTitle"))).toBeTruthy();
      expect(getCircle).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});

describe("rename", () => {
  const field = () => screen.getByLabelText(t("circles.manage.rename.label"));

  it("saves the cleaned-up name and confirms", async () => {
    jest.mocked(updateCircle).mockResolvedValue(circle({ name: "Home" }));
    await renderView();
    await fireEvent.changeText(
      await screen.findByLabelText(t("circles.manage.rename.label")),
      "  Home ",
    );
    await fireEvent.press(screen.getByText(t("circles.manage.rename.save")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.manage.rename.saved")),
    );
    expect(updateCircle).toHaveBeenCalledWith("tok", "c-1", { name: "Home" });
  });

  it("rejects a blank name before calling the server", async () => {
    await renderView();
    await fireEvent.changeText(
      await screen.findByLabelText(t("circles.manage.rename.label")),
      "   ",
    );
    await fireEvent.press(screen.getByText(t("circles.manage.rename.save")));
    expect(await screen.findByText(t("circles.manage.rename.empty"))).toBeTruthy();
    expect(updateCircle).not.toHaveBeenCalled();
  });

  it("explains a server rejection", async () => {
    jest.mocked(updateCircle).mockRejectedValue(new ApiError("forbidden", 403));
    await renderView();
    await fireEvent.changeText(
      await screen.findByLabelText(t("circles.manage.rename.label")),
      "Home",
    );
    await fireEvent.press(screen.getByText(t("circles.manage.rename.save")));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(t("circles.manage.error.forbidden")),
    );
    expect(field().props.value).toBe("Home");
  });
});

describe("members", () => {
  it("offers owner-only role changes and removal, never on me, the owner or a child", async () => {
    await renderView(circle({ members: [ME, SARA, BILAL, ALI] }));
    await screen.findByTestId("manage-member-m-bilal");
    // I'm the owner here: the owner note, never actions on myself.
    expect(memberRow("m-me").getByText(t("circles.manage.members.note.owner"))).toBeTruthy();
    expect(memberRow("m-me").getByText(t("circles.manage.members.you"))).toBeTruthy();
    expect(memberRow("m-me").queryByText(t("circles.manage.members.remove"))).toBeNull();
    expect(memberRow("m-sara").getByText(t("circles.manage.members.makeRole.member"))).toBeTruthy();
    expect(
      memberRow("m-bilal").getByText(t("circles.manage.members.makeRole.parent")),
    ).toBeTruthy();
    expect(memberRow("child-ali").getByText("Ali")).toBeTruthy();
    expect(memberRow("child-ali").queryByText(t("circles.manage.members.remove"))).toBeNull();
    expect(memberRow("child-ali").getByText(t("circles.manage.members.note.child"))).toBeTruthy();
  });

  it("opens a child's profile instead of removing them", async () => {
    await renderView(circle({ members: [ME, ALI] }));
    await fireEvent.press(await screen.findByText(t("circles.manage.members.openChild")));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/family/child/[childId]",
      params: { childId: "child-ali", circleId: "c-1" },
    });
  });

  it("lets a co-parent remove members but not another parent", async () => {
    const meParent = makeCircleMember({ memberId: "m-me", isMe: true, role: "parent" });
    const owner = makeCircleMember({ memberId: "m-own", role: "owner", displayName: "Owner" });
    await renderView(circle({ myRole: "parent", members: [owner, meParent, SARA, BILAL] }));
    await screen.findByTestId("manage-member-m-sara");
    expect(memberRow("m-sara").queryByText(t("circles.manage.members.remove"))).toBeNull();
    expect(
      memberRow("m-sara").getByText(t("circles.manage.members.note.ownerOnlyParent")),
    ).toBeTruthy();
    expect(memberRow("m-bilal").getByText(t("circles.manage.members.remove"))).toBeTruthy();
    expect(memberRow("m-own").getByText(t("circles.manage.members.note.owner"))).toBeTruthy();
    // A co-parent leaves (the owner deletes): the self note points at Leave.
    expect(memberRow("m-me").getByText(t("circles.manage.members.note.self"))).toBeTruthy();
    // Role changes are owner-only.
    expect(screen.queryByText(t("circles.manage.members.makeRole.parent"))).toBeNull();
  });

  it("offers no role change in a partner circle (one role only)", async () => {
    await renderView(circle({ type: "partner", members: [ME, BILAL] }));
    await screen.findByTestId("manage-member-m-bilal");
    expect(screen.queryByText(t("circles.manage.members.makeRole.member"))).toBeNull();
    expect(memberRow("m-bilal").getByText(t("circles.manage.members.remove"))).toBeTruthy();
  });

  it("only removes ordinary partners when I'm the partner circle's owner", async () => {
    const meMember = makeCircleMember({ memberId: "m-me", isMe: true, role: "member" });
    const owner = makeCircleMember({ memberId: "m-own", role: "owner", displayName: "Owner" });
    await renderView(
      circle({ type: "partner", myRole: "member", members: [owner, meMember, BILAL] }),
    );
    await screen.findByTestId("manage-member-m-bilal");
    expect(screen.queryByText(t("circles.manage.members.remove"))).toBeNull();
    expect(
      memberRow("m-bilal").getByText(t("circles.manage.members.note.ownerOnlyPartner")),
    ).toBeTruthy();
    // Renaming and invites stay available to every partner.
    expect(screen.getByText(t("circles.manage.rename.title"))).toBeTruthy();
  });

  it("lets a khatm admin remove ordinary members but not another admin", async () => {
    const meAdmin = makeCircleMember({ memberId: "m-me", isMe: true, role: "admin" });
    const owner = makeCircleMember({ memberId: "m-own", role: "owner", displayName: "Owner" });
    const otherAdmin = makeCircleMember({ memberId: "m-adm", role: "admin", displayName: "Hana" });
    await renderView(
      circle({
        type: "khatm_group",
        myRole: "admin",
        members: [owner, meAdmin, otherAdmin, BILAL],
      }),
    );
    await screen.findByTestId("manage-member-m-adm");
    expect(memberRow("m-adm").queryByText(t("circles.manage.members.remove"))).toBeNull();
    expect(
      memberRow("m-adm").getByText(t("circles.manage.members.note.ownerOnlyAdmin")),
    ).toBeTruthy();
    expect(memberRow("m-bilal").getByText(t("circles.manage.members.remove"))).toBeTruthy();
    // Role changes (including an admin's) are the owner's.
    expect(screen.queryByText(t("circles.manage.members.makeRole.member"))).toBeNull();
  });

  describe("promote to parent", () => {
    const LABEL = t("circles.manage.members.confirm.typeName", { name: "Bilal" });
    const AISHA = makeCircleMember({
      memberId: "child-aisha",
      memberKind: "child",
      role: "child",
      displayName: null,
      child: { nickname: "Aisha", birthYear: 2016, avatar: null, ageBand: "gentle" },
    });

    it("names the children and needs the member's name typed before Make parent", async () => {
      jest.mocked(updateMemberRole).mockResolvedValue(circle());
      await renderView(circle({ members: [ME, BILAL, ALI, AISHA] }));
      await fireEvent.press(await screen.findByText(t("circles.manage.members.makeRole.parent")));
      expect(
        screen.getByText(t("circles.manage.members.confirm.roleTitle.parent", { name: "Bilal" })),
      ).toBeTruthy();
      expect(
        screen.getByText(
          t("circles.manage.members.confirm.role.family.parent", { children: "Ali, Aisha" }),
        ),
      ).toBeTruthy();
      // Confirm is off until the name matches (case-insensitive).
      await confirm(t("circles.manage.members.makeRole.parent"));
      expect(updateMemberRole).not.toHaveBeenCalled();
      await fireEvent.changeText(screen.getByLabelText(LABEL), " bilal ");
      await confirm(t("circles.manage.members.makeRole.parent"));
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(t("circles.manage.members.roleChanged")),
      );
      expect(updateMemberRole).toHaveBeenCalledWith("tok", "c-1", "m-bilal", "parent");
    });

    it("says when there are no children yet", async () => {
      await renderView(circle({ members: [ME, BILAL] }));
      await fireEvent.press(await screen.findByText(t("circles.manage.members.makeRole.parent")));
      expect(
        screen.getByText(t("circles.manage.members.confirm.role.family.parentNoChildren")),
      ).toBeTruthy();
    });

    it("falls back to a fixed word when the member has no name here", async () => {
      jest.mocked(updateMemberRole).mockResolvedValue(circle());
      const nameless = makeCircleMember({ memberId: "m-x", role: "member", displayName: null });
      await renderView(circle({ members: [ME, nameless] }));
      await fireEvent.press(await screen.findByText(t("circles.manage.members.makeRole.parent")));
      const word = t("circles.manage.members.confirm.typeFallbackWord");
      const field = screen.getByLabelText(
        t("circles.manage.members.confirm.typeFallback", { word }),
      );
      await fireEvent.changeText(field, word.toUpperCase());
      await confirm(t("circles.manage.members.makeRole.parent"));
      await waitFor(() =>
        expect(updateMemberRole).toHaveBeenCalledWith("tok", "c-1", "m-x", "parent"),
      );
    });

    it("keeps demoting a parent to an ordinary confirmation", async () => {
      jest.mocked(updateMemberRole).mockResolvedValue(circle());
      await renderView(circle({ members: [ME, SARA, ALI] }));
      await fireEvent.press(await screen.findByText(t("circles.manage.members.makeRole.member")));
      expect(screen.getByText(t("circles.manage.members.confirm.role.family.member"))).toBeTruthy();
      expect(
        screen.queryByLabelText(t("circles.manage.members.confirm.typeName", { name: "Sara" })),
      ).toBeNull();
      await confirm(t("circles.manage.members.makeRole.member"));
      await waitFor(() =>
        expect(updateMemberRole).toHaveBeenCalledWith("tok", "c-1", "m-sara", "member"),
      );
    });
  });

  it("removes a member after a destructive confirmation and refreshes the list", async () => {
    await renderView(circle({ type: "khatm_group", members: [ME, BILAL] }));
    await fireEvent.press(await screen.findByText(t("circles.manage.members.remove")));
    expect(screen.getByText(t("circles.manage.members.confirm.remove.khatm_group"))).toBeTruthy();
    jest.mocked(getCircle).mockResolvedValue(circle({ type: "khatm_group", members: [ME] }));
    await fireEvent.press(screen.getByText(t("circles.manage.members.confirm.removeButton")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.manage.members.removed")),
    );
    expect(removeMember).toHaveBeenCalledWith("tok", "c-1", "m-bilal");
    await waitFor(() => expect(screen.queryByTestId("manage-member-m-bilal")).toBeNull());
  });

  it("keeps the dialog open with the reason when the server refuses", async () => {
    jest.mocked(removeMember).mockRejectedValue(new ApiError("forbidden", 403));
    await renderView(circle({ members: [ME, BILAL] }));
    await fireEvent.press(await screen.findByText(t("circles.manage.members.remove")));
    await fireEvent.press(screen.getByText(t("circles.manage.members.confirm.removeButton")));
    expect(await screen.findByText(t("circles.manage.error.forbidden"))).toBeTruthy();
    expect(mockToast.success).not.toHaveBeenCalled();
    // The circle is re-read: my role may have changed.
    await waitFor(() => expect(getCircle).toHaveBeenCalledTimes(2));
  });
});

describe("invites", () => {
  it("lists pending invites and says when there are none", async () => {
    await renderView();
    expect(await screen.findByText(t("circles.manage.invites.emptyTitle"))).toBeTruthy();
  });

  it("revokes an invite after confirming", async () => {
    jest.mocked(listInvites).mockResolvedValue([INVITE]);
    await renderView();
    expect(await screen.findByText(t("circles.manage.invites.role.member"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("circles.manage.invites.revoke")));
    expect(screen.getByText(t("circles.manage.invites.confirmBody"))).toBeTruthy();
    jest.mocked(listInvites).mockResolvedValue([]);
    await fireEvent.press(screen.getByText(t("circles.manage.invites.confirmButton")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.manage.invites.revoked")),
    );
    expect(revokeInvite).toHaveBeenCalledWith("tok", "c-1", "inv-1");
    expect(await screen.findByText(t("circles.manage.invites.emptyTitle"))).toBeTruthy();
  });

  it("shows a retryable error instead of an empty list when invites fail to load", async () => {
    jest.mocked(listInvites).mockRejectedValue(new ApiError("bad", 400));
    await renderView();
    expect(await screen.findByText(t("circles.manage.invites.loadError"))).toBeTruthy();
    expect(screen.queryByText(t("circles.manage.invites.emptyTitle"))).toBeNull();
  });

  it("says an invite was already used or revoked (404)", async () => {
    jest.mocked(listInvites).mockResolvedValue([INVITE]);
    jest.mocked(revokeInvite).mockRejectedValue(new ApiError("gone", 404));
    await renderView();
    await fireEvent.press(await screen.findByText(t("circles.manage.invites.revoke")));
    await fireEvent.press(screen.getByText(t("circles.manage.invites.confirmButton")));
    expect(await screen.findByText(t("circles.manage.error.notFound"))).toBeTruthy();
  });
});

describe("group khatms", () => {
  const khatmCircle = () => circle({ type: "khatm_group", members: [ME, BILAL] });

  it("only appears in group khatm circles", async () => {
    await renderView();
    await screen.findByText(t("circles.manage.rename.title"));
    expect(screen.queryByText(t("circles.manage.khatms.title"))).toBeNull();
    expect(listKhatms).not.toHaveBeenCalled();
  });

  it("deletes a khatm after a destructive confirmation", async () => {
    jest.mocked(listKhatms).mockResolvedValue([KHATM]);
    await renderView(khatmCircle());
    expect(await screen.findByText("Ramadan khatm")).toBeTruthy();
    await fireEvent.press(screen.getByText(t("circles.manage.khatms.delete")));
    expect(
      screen.getByText(t("circles.manage.khatms.confirmTitle", { title: "Ramadan khatm" })),
    ).toBeTruthy();
    jest.mocked(listKhatms).mockResolvedValue([]);
    await fireEvent.press(screen.getByText(t("circles.manage.khatms.confirmButton")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.manage.khatms.deleted")),
    );
    expect(deleteKhatm).toHaveBeenCalledWith("tok", "c-1", "k-1");
    expect(await screen.findByText(t("circles.manage.khatms.emptyTitle"))).toBeTruthy();
  });

  it("keeps the khatm when the delete fails offline", async () => {
    jest.mocked(listKhatms).mockResolvedValue([KHATM]);
    jest.mocked(deleteKhatm).mockRejectedValue(new ApiError("offline", 0));
    await renderView(khatmCircle());
    await fireEvent.press(await screen.findByText(t("circles.manage.khatms.delete")));
    await fireEvent.press(screen.getByText(t("circles.manage.khatms.confirmButton")));
    expect(await screen.findByText(t("uiFeedback.needsInternet"))).toBeTruthy();
    expect(screen.getByText("Ramadan khatm")).toBeTruthy();
  });
});
