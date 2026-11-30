import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Share } from "react-native";

import { InvitePanel, inviteJoinUrl } from "@/components/circles/invite-panel";
import i18n from "@/i18n";
import { createInvite, type InviteCreated } from "@/lib/circles/api";
import { useCircleAction } from "@/lib/circles/hooks";
import { isNearbyAvailable } from "@/lib/nearby/native";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/components/share/brand-qr-code",
  () => require("@/test-support/mocks/brand-qr-code").brandQrCodeMock,
);
jest.mock("@/lib/circles/api", () => ({ createInvite: jest.fn() }));
jest.mock("@/lib/circles/hooks", () => ({ useCircleAction: jest.fn() }));
jest.mock("@/lib/nearby/native", () => ({ isNearbyAvailable: jest.fn(() => false) }));
jest.mock("@/components/circles/nearby/nearby-host-panel", () => {
  const { Text: RNText } = require("react-native");
  return {
    NearbyHostPanel: ({ circleId, role }: { circleId: string; role: string }) => (
      <RNText>{`nearby:${circleId}:${role}`}</RNText>
    ),
  };
});

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

const action = {
  isPending: false,
  mutateAsync: jest.fn(),
};

function makeInvite(overrides: Partial<InviteCreated> = {}): InviteCreated {
  return {
    id: "inv-1",
    role: "member",
    maxUses: 1,
    uses: 0,
    expiresAt: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-11-30T10:00:00.000Z",
    code: "abcdefgh23",
    joinPath: "circle/join/ABCDEFGH23",
    ...overrides,
  };
}

type Props = Partial<Parameters<typeof InvitePanel>[0]>;

async function renderPanel(props: Props = {}) {
  return renderWithTheme(
    <InvitePanel
      circleId="c-1"
      inviteRole="member"
      shareKind="partner"
      title="Invite a partner"
      hint="Share the code"
      {...props}
    />,
  );
}

/** Replaces (or removes, with `undefined`) `globalThis.navigator` for one test. */
function stubNavigator(value: unknown): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value });
  return () => {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else delete (globalThis as Record<string, unknown>).navigator;
  };
}

async function createOne(invite = makeInvite()) {
  action.mutateAsync.mockResolvedValueOnce(invite);
  await fireEvent.press(screen.getByText(t("circles.invite.create")));
  await screen.findByText("ABCDE-FGH23");
}

let restoreNavigator: () => void = () => {};

beforeEach(() => {
  jest.clearAllMocks();
  action.isPending = false;
  jest.mocked(isNearbyAvailable).mockReturnValue(false);
  jest.mocked(useCircleAction).mockImplementation(((fn: (token: string) => Promise<unknown>) => {
    // The panel passes its own `createInvite` call; hand it a token so it runs.
    action.mutateAsync.mockImplementation(() => fn("tok"));
    return action;
  }) as unknown as typeof useCircleAction);
  restoreNavigator = () => {};
});

afterEach(() => {
  restoreNavigator();
  jest.restoreAllMocks();
});

describe("inviteJoinUrl", () => {
  it("builds the normalized HTTPS join link", () => {
    expect(inviteJoinUrl("abcde-fgh23")).toMatch(/\/circle\/join\/ABCDEFGH23$/);
    expect(inviteJoinUrl("abcde-fgh23")).toMatch(/^https:\/\//);
  });
});

describe("InvitePanel", () => {
  it("shows the title, hint and a create button before any invite exists", async () => {
    await renderPanel();
    expect(screen.getByText("Invite a partner")).toBeTruthy();
    expect(screen.getByText("Share the code")).toBeTruthy();
    expect(screen.getByText(t("circles.invite.create"))).toBeTruthy();
    expect(screen.queryByText(t("circles.invite.share"))).toBeNull();
  });

  it("creates an invite for the given role through the API and shows code, QR, link and expiry", async () => {
    jest.mocked(createInvite).mockResolvedValueOnce(makeInvite());
    await renderPanel({ inviteRole: "parent" });
    await fireEvent.press(screen.getByText(t("circles.invite.create")));

    expect(await screen.findByText("ABCDE-FGH23")).toBeTruthy();
    expect(createInvite).toHaveBeenCalledWith("tok", "c-1", { role: "parent" });
    expect(screen.getByLabelText(t("circles.invite.codeA11y", { code: "a b c d e f g h 2 3" })));
    const url = inviteJoinUrl("abcdefgh23");
    expect(screen.getByLabelText(t("circles.invite.qrA11y")).props.children).toBe(`qr:200:${url}`);
    expect(screen.getByText(url)).toBeTruthy();
    expect(screen.getByText(/can be used once/)).toBeTruthy();
  });

  it("uses the shared-expiry copy for a multi-use invite", async () => {
    await renderPanel();
    await createOne(makeInvite({ maxUses: 5 }));
    expect(screen.getByText(/anyone in your group can use it/)).toBeTruthy();
  });

  it("toasts when the invite can't be created", async () => {
    await renderPanel();
    action.mutateAsync.mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText(t("circles.invite.create")));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t("circles.invite.error")));
    expect(screen.queryByText("ABCDE-FGH23")).toBeNull();
  });

  it("replaces the code with a fresh one on 'New code'", async () => {
    await renderPanel();
    await createOne();
    action.mutateAsync.mockResolvedValueOnce(makeInvite({ code: "zzzzz99999" }));
    await fireEvent.press(screen.getByText(t("circles.invite.another")));
    expect(await screen.findByText("ZZZZZ-99999")).toBeTruthy();
    expect(screen.queryByText("ABCDE-FGH23")).toBeNull();
  });

  it("shares a message carrying the code, link and khatm title", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
    await renderPanel({ shareKind: "khatm", shareTitle: "Ramadan" });
    await createOne();
    await fireEvent.press(screen.getByText(t("circles.invite.share")));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const { message } = share.mock.calls[0][0] as { message: string };
    expect(message).toContain('"Ramadan"');
    expect(message).toContain("ABCDE-FGH23");
    expect(message).toContain(inviteJoinUrl("abcdefgh23"));
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it("copies the message instead when the share sheet fails", async () => {
    const writeText = jest.fn(async () => {});
    restoreNavigator = stubNavigator({ clipboard: { writeText } });
    jest.spyOn(Share, "share").mockRejectedValue(new Error("unsupported"));
    await renderPanel();
    await createOne();
    await fireEvent.press(screen.getByText(t("circles.invite.share")));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith(t("common.copied")));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("ABCDE-FGH23"));
  });

  it("says sharing failed when neither share nor clipboard is available", async () => {
    restoreNavigator = stubNavigator(undefined);
    jest.spyOn(Share, "share").mockRejectedValue(new Error("unsupported"));
    await renderPanel();
    await createOne();
    expect(screen.queryByText(t("circles.invite.copyCode"))).toBeNull();
    await fireEvent.press(screen.getByText(t("circles.invite.share")));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(t("circles.invite.shareFailed")),
    );
  });

  it("says sharing failed when the clipboard write throws", async () => {
    const writeText = jest.fn(async () => {
      throw new Error("denied");
    });
    restoreNavigator = stubNavigator({ clipboard: { writeText } });
    jest.spyOn(Share, "share").mockRejectedValue(new Error("unsupported"));
    await renderPanel();
    await createOne();
    await fireEvent.press(screen.getByText(t("circles.invite.share")));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(t("circles.invite.shareFailed")),
    );
    expect(writeText).toHaveBeenCalled();
  });

  it("copies just the formatted code", async () => {
    const writeText = jest.fn(async () => {});
    restoreNavigator = stubNavigator({ clipboard: { writeText } });
    await renderPanel();
    await createOne();
    await fireEvent.press(screen.getByText(t("circles.invite.copyCode")));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith(t("common.copied")));
    expect(writeText).toHaveBeenCalledWith("ABCDE-FGH23");
  });

  it("toasts when copying the code fails", async () => {
    const writeText = jest.fn(async () => {
      throw new Error("denied");
    });
    restoreNavigator = stubNavigator({ clipboard: { writeText } });
    await renderPanel();
    await createOne();
    await fireEvent.press(screen.getByText(t("circles.invite.copyCode")));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(t("circles.invite.shareFailed")),
    );
  });

  it("hides the copy button when the navigator has no clipboard", async () => {
    restoreNavigator = stubNavigator({ userAgent: "jest" });
    await renderPanel();
    await createOne();
    expect(screen.queryByText(t("circles.invite.copyCode"))).toBeNull();
  });

  it("shows a spinner-state create button while creating", async () => {
    action.isPending = true;
    await renderPanel();
    const button = screen.getByRole("button");
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ busy: true }));
  });

  it("leaves out the QR code on TV", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderPanel();
      await createOne();
      expect(screen.queryByLabelText(t("circles.invite.qrA11y"))).toBeNull();
      expect(screen.getByText(inviteJoinUrl("abcdefgh23"))).toBeTruthy();
    } finally {
      restore();
    }
  });

  describe("nearby tab", () => {
    beforeEach(() => {
      jest.mocked(isNearbyAvailable).mockReturnValue(true);
    });

    it("offers the nearby host panel for member / parent invites", async () => {
      await renderPanel({ inviteRole: "parent" });
      await fireEvent.press(screen.getByText(t("nearby.tabs.nearby")));
      expect(screen.getByText("nearby:c-1:parent")).toBeTruthy();
      expect(screen.queryByText(t("circles.invite.create"))).toBeNull();
    });

    it("has no nearby tab for admin invites", async () => {
      await renderPanel({ inviteRole: "admin" });
      expect(screen.queryByText(t("nearby.tabs.nearby"))).toBeNull();
      expect(screen.getByText(t("circles.invite.create"))).toBeTruthy();
    });
  });
});
