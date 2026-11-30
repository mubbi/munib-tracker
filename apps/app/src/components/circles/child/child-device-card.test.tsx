import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { ChildDeviceCard, childLinkUrl } from "@/components/circles/child/child-device-card";
import { createChildDeviceLink, revokeChildDevice } from "@/lib/circles/api";
import { useCircleAction } from "@/lib/circles/hooks";
import { makeChildProfile } from "@/test-support/circles";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { mockNearbyNative, resetNearbyMocks } from "@/test-support/nearby";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/components/share/brand-qr-code",
  () => require("@/test-support/mocks/brand-qr-code").brandQrCodeMock,
);
jest.mock("@/lib/nearby/native", () => require("@/test-support/nearby").nearbyNativeMock);
jest.mock("@/components/circles/nearby/nearby-host-panel", () => {
  const { Text } = require("react-native");
  return {
    NearbyHostPanel: ({ circleId, childId }: { circleId: string; childId?: string }) => (
      <Text>{`nearby host ${circleId}/${childId}`}</Text>
    ),
  };
});
jest.mock("@/lib/circles/hooks", () => ({ useCircleAction: jest.fn() }));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  createChildDeviceLink: jest.fn(),
  revokeChildDevice: jest.fn(async () => undefined),
}));

const createLink = jest.mocked(createChildDeviceLink);
const revoke = jest.mocked(revokeChildDevice);

beforeEach(() => {
  resetToastMock();
  resetNearbyMocks();
  createLink.mockReset().mockResolvedValue({
    linkToken: "tok/123",
    expiresAt: "2026-11-24T10:05:00.000Z",
  });
  revoke.mockReset().mockResolvedValue(undefined);
  jest
    .mocked(useCircleAction)
    .mockImplementation(
      (fn) => ({ mutateAsync: () => fn("parent-tok"), isPending: false }) as never,
    );
});

describe("childLinkUrl", () => {
  it("points the camera at the kids link route with an encoded token", () => {
    const url = childLinkUrl("a/b c");
    expect(url).toMatch(/^https:\/\//);
    expect(url).toContain("/kids/link?token=a%2Fb%20c");
  });
});

describe("ChildDeviceCard", () => {
  it("shows a one-time QR once the parent asks for a link", async () => {
    await renderWithTheme(<ChildDeviceCard circleId="c-fam" child={makeChildProfile()} />);
    expect(
      screen.getByText(
        "Show this QR code to your child's phone or tablet. Their camera opens the app in kids mode — no email or password.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("QR code to link your child's device")).toBeNull();
    expect(screen.queryByText("Unlink device")).toBeNull();
    await fireEvent.press(screen.getByText("Show QR code"));
    const qr = await screen.findByLabelText("QR code to link your child's device");
    expect(createLink).toHaveBeenCalledWith("parent-tok", "c-fam", "child-1");
    expect(qr.props.children).toBe(`qr:220:${childLinkUrl("tok/123")}`);
    expect(screen.getByText("tok/123")).toBeTruthy();
    expect(screen.getByText("Valid for 5 minutes and works once.")).toBeTruthy();
  });

  it("toasts when the link can't be created", async () => {
    createLink.mockRejectedValueOnce(new Error("boom"));
    await renderWithTheme(<ChildDeviceCard circleId="c-fam" child={makeChildProfile()} />);
    await fireEvent.press(screen.getByText("Show QR code"));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText("QR code to link your child's device")).toBeNull();
  });

  it("offers relink and unlink for a linked device", async () => {
    await renderWithTheme(
      <ChildDeviceCard
        circleId="c-fam"
        child={makeChildProfile({ linkedDeviceAt: "2026-11-20T10:00:00.000Z" })}
      />,
    );
    expect(screen.getByText("A device is linked. Linking again replaces it.")).toBeTruthy();
    expect(screen.getByText("Link a new device")).toBeTruthy();
    await fireEvent.press(screen.getByText("Unlink device"));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("Device unlinked"));
    expect(revoke).toHaveBeenCalledWith("parent-tok", "c-fam", "child-1");
  });

  it("offers the nearby link to the parent", async () => {
    await renderWithTheme(<ChildDeviceCard circleId="c-fam" child={makeChildProfile()} />);
    await fireEvent.press(screen.getByText("Nearby"));
    expect(screen.getByText("nearby host c-fam/child-1")).toBeTruthy();
    expect(screen.queryByText("Show QR code")).toBeNull();
  });

  it("keeps only the QR while parental consent is pending", async () => {
    await renderWithTheme(
      <ChildDeviceCard circleId="c-fam" child={makeChildProfile({ consentPending: true })} />,
    );
    expect(mockNearbyNative.isNearbyAvailable).toHaveBeenCalled();
    expect(screen.queryByText("Nearby")).toBeNull();
    expect(screen.getByText("Show QR code")).toBeTruthy();
  });
});
