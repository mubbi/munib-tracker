import { ApiError } from "@munib-tracker/api-client";
import type { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { ManageOwnershipSection } from "@/components/circles/manage/manage-ownership-section";
import { OwnershipOfferCard } from "@/components/circles/ownership/ownership-offer-card";
import i18n from "@/i18n";
import {
  type CircleDetail,
  type CircleMember,
  cancelOwnershipTransfer,
  offerOwnershipTransfer,
  respondToOwnershipTransfer,
} from "@/lib/circles/api";
import { makeCircleDetail, makeCircleMember } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { settleQueries } from "@/test-support/query-client";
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
  offerOwnershipTransfer: jest.fn(),
  cancelOwnershipTransfer: jest.fn(),
  respondToOwnershipTransfer: jest.fn(),
}));

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);
const DAY = 86_400_000;

const OWNER = makeCircleMember({ memberId: "m-own", role: "owner", displayName: "Amina" });
const BILAL = makeCircleMember({ memberId: "m-b", role: "member", displayName: "Bilal" });
const ALI: CircleMember = makeCircleMember({
  memberId: "c-ali",
  memberKind: "child",
  role: "child",
  displayName: null,
  child: { nickname: "Ali", birthYear: 2018, avatar: null, ageBand: "gentle" },
});

function pending(toMemberId: string, expiresInMs: number) {
  return {
    toMemberId,
    createdAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
  };
}

/** The owner's view of a family with Bilal and one child. */
function ownerCircle(overrides: Partial<CircleDetail> = {}): CircleDetail {
  return makeCircleDetail({
    id: "c-1",
    name: "Our family",
    type: "family",
    myRole: "owner",
    myMemberId: "m-own",
    members: [{ ...OWNER, isMe: true }, BILAL, ALI],
    ...overrides,
  });
}

/** Bilal's view of the same family, with an offer to him. */
function targetCircle(expiresInMs = 3 * DAY, overrides: Partial<CircleDetail> = {}): CircleDetail {
  return makeCircleDetail({
    id: "c-1",
    name: "Our family",
    type: "family",
    myRole: "member",
    myMemberId: "m-b",
    members: [OWNER, { ...BILAL, isMe: true }, ALI],
    pendingOwnershipTransfer: pending("m-b", expiresInMs),
    ...overrides,
  });
}

/** The rendered tree's query client — settle it at the end of a test that ran a mutation. */
let client: QueryClient;

async function render(ui: React.ReactElement) {
  const wrapper = createQueryWrapper();
  client = wrapper.client;
  await renderWithTheme(<wrapper.QueryWrapper>{ui}</wrapper.QueryWrapper>);
}

const confirmButton = (label: string) => {
  const all = screen.getAllByText(label);
  const last = all[all.length - 1];
  if (!last) throw new Error(`no ${label}`);
  return last;
};

beforeEach(() => {
  resetAuthMock();
  setMockAuth({ session: { accessToken: "tok", userId: "u-1" }, isGuest: false });
  resetToastMock();
  resetExpoRouterMock();
  jest.mocked(offerOwnershipTransfer).mockReset().mockResolvedValue(undefined);
  jest.mocked(cancelOwnershipTransfer).mockReset().mockResolvedValue(undefined);
  jest.mocked(respondToOwnershipTransfer).mockReset().mockResolvedValue(undefined);
});

describe("owner: transfer ownership", () => {
  async function openOffer() {
    await render(<ManageOwnershipSection circle={ownerCircle()} disabled={false} />);
    await fireEvent.press(screen.getByText(t("circles.ownership.transfer")));
    // Only adults are offered (never the child profile).
    expect(screen.queryByText("Ali")).toBeNull();
    await fireEvent.press(screen.getByText(t("circles.ownership.choose")));
  }

  it("states what the new owner gets (the children, by name) and needs their name typed", async () => {
    await openOffer();
    expect(screen.getByText(t("circles.ownership.confirmTitle", { name: "Bilal" }))).toBeTruthy();
    expect(
      screen.getByText(
        t("circles.ownership.consequence.family", { name: "Bilal", children: "Ali" }),
      ),
    ).toBeTruthy();
    await fireEvent.press(confirmButton(t("circles.ownership.confirmButton")));
    expect(offerOwnershipTransfer).not.toHaveBeenCalled();
    await fireEvent.changeText(
      screen.getByLabelText(t("circles.manage.members.confirm.typeName", { name: "Bilal" })),
      " BILAL ",
    );
    await fireEvent.press(confirmButton(t("circles.ownership.confirmButton")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.ownership.offered")),
    );
    expect(offerOwnershipTransfer).toHaveBeenCalledWith("tok", "c-1", "m-b");
    await settleQueries(client);
  });

  it("explains the daily offer limit instead of the server's English", async () => {
    jest
      .mocked(offerOwnershipTransfer)
      .mockRejectedValue(new ApiError("Too many ownership transfers", 429));
    await openOffer();
    await fireEvent.changeText(
      screen.getByLabelText(t("circles.manage.members.confirm.typeName", { name: "Bilal" })),
      "Bilal",
    );
    await fireEvent.press(confirmButton(t("circles.ownership.confirmButton")));
    expect(await screen.findByText(t("circles.ownership.error.tooMany"))).toBeTruthy();
    expect(screen.queryByText("Too many ownership transfers")).toBeNull();
    await settleQueries(client);
  });

  it("shows a pending offer with its target, expiry and Cancel", async () => {
    await render(
      <ManageOwnershipSection
        circle={ownerCircle({ pendingOwnershipTransfer: pending("m-b", 3 * DAY - 60_000) })}
        disabled={false}
      />,
    );
    expect(screen.getByText(t("circles.ownership.pendingTitle", { name: "Bilal" }))).toBeTruthy();
    expect(screen.getByText(t("circles.ownership.expiresIn", { count: 3 }))).toBeTruthy();
    expect(screen.queryByText(t("circles.ownership.transfer"))).toBeNull();
    await fireEvent.press(screen.getByText(t("circles.ownership.cancel")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.ownership.cancelled")),
    );
    expect(cancelOwnershipTransfer).toHaveBeenCalledWith("tok", "c-1");
    await settleQueries(client);
  });

  it("says when cancelling found no offer left", async () => {
    jest
      .mocked(cancelOwnershipTransfer)
      .mockRejectedValue(
        new ApiError("x", 404, { statusCode: 404, message: "x", code: "NO_PENDING_TRANSFER" }),
      );
    await render(
      <ManageOwnershipSection
        circle={ownerCircle({ pendingOwnershipTransfer: pending("m-b", DAY / 2) })}
        disabled={false}
      />,
    );
    expect(screen.getByText(t("circles.ownership.expiresSoon"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("circles.ownership.cancel")));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(t("circles.ownership.error.noPending")),
    );
    await settleQueries(client);
  });

  it("offers again after the last offer expired", async () => {
    await render(
      <ManageOwnershipSection
        circle={ownerCircle({ pendingOwnershipTransfer: pending("m-b", -DAY) })}
        disabled={false}
      />,
    );
    expect(screen.getByText(t("circles.ownership.lastOfferExpired"))).toBeTruthy();
    expect(screen.getByText(t("circles.ownership.transfer"))).toBeTruthy();
  });

  it("says when there's no adult to hand over to", async () => {
    await render(
      <ManageOwnershipSection
        circle={ownerCircle({ members: [{ ...OWNER, isMe: true }, ALI] })}
        disabled={false}
      />,
    );
    expect(screen.getByText(t("circles.ownership.noCandidates"))).toBeTruthy();
  });
});

describe("target: answer an ownership offer", () => {
  it("says what they'd take on (the children by name) and accepts only after confirming", async () => {
    await render(<OwnershipOfferCard circle={targetCircle()} />);
    const body = t("circles.ownership.offerBody.family", { name: "Amina", children: "Ali" });
    expect(screen.getByText(body)).toBeTruthy();
    await fireEvent.press(screen.getByText(t("circles.ownership.accept")));
    expect(respondToOwnershipTransfer).not.toHaveBeenCalled();
    expect(
      screen.getByText(t("circles.ownership.acceptTitle", { circle: "Our family" })),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText(t("circles.ownership.acceptButton")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.ownership.accepted")),
    );
    expect(respondToOwnershipTransfer).toHaveBeenCalledWith("tok", "c-1", "accept");
    await settleQueries(client);
  });

  it("declines in one tap", async () => {
    await render(<OwnershipOfferCard circle={targetCircle()} />);
    await fireEvent.press(screen.getByText(t("circles.ownership.decline")));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(t("circles.ownership.declined")),
    );
    expect(respondToOwnershipTransfer).toHaveBeenCalledWith("tok", "c-1", "decline");
    await settleQueries(client);
  });

  it("shows an expired offer without accept / decline", async () => {
    await render(<OwnershipOfferCard circle={targetCircle(-1)} />);
    expect(screen.getByText(t("circles.ownership.offerExpired"))).toBeTruthy();
    expect(screen.queryByText(t("circles.ownership.accept"))).toBeNull();
  });

  it("explains an offer that expired while deciding", async () => {
    jest
      .mocked(respondToOwnershipTransfer)
      .mockRejectedValue(
        new ApiError("x", 410, { statusCode: 410, message: "x", code: "TRANSFER_EXPIRED" }),
      );
    await render(<OwnershipOfferCard circle={targetCircle()} />);
    await fireEvent.press(screen.getByText(t("circles.ownership.accept")));
    await fireEvent.press(screen.getByText(t("circles.ownership.acceptButton")));
    expect(await screen.findByText(t("circles.ownership.error.expired"))).toBeTruthy();
    expect(mockToast.success).not.toHaveBeenCalled();
    await settleQueries(client);
  });

  it("is shown only to the member the offer is for", async () => {
    await render(
      <OwnershipOfferCard
        circle={ownerCircle({ pendingOwnershipTransfer: pending("m-b", DAY) })}
      />,
    );
    expect(screen.queryByTestId("ownership-offer-card")).toBeNull();
  });
});
