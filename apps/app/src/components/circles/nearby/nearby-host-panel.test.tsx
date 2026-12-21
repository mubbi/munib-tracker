import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import type { NearbyRequest } from "@/lib/circles/api";
import type { NearbyHostState } from "@/lib/nearby/machine";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { makeNearbyRequest, makeNearbySession, resetNearbyMocks } from "@/test-support/nearby";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/nearby/native", () => require("@/test-support/nearby").nearbyNativeMock);
jest.mock("@/lib/nearby/permissions", () => require("@/test-support/nearby").nearbyPermissionsMock);

const mockHost = {
  state: { kind: "idle" } as NearbyHostState,
  requests: [] as NearbyRequest[],
  start: jest.fn(async () => undefined),
  grant: jest.fn(async () => undefined),
  stop: jest.fn(),
  decide: jest.fn(async (_id: string, _decision: string) => undefined),
};
jest.mock("@/lib/nearby/use-nearby-host", () => ({
  ...jest.requireActual("@/lib/nearby/use-nearby-host"),
  useNearbyHost: () => mockHost,
}));

import { NearbyHostPanel } from "./nearby-host-panel";

function visible(requests: NearbyRequest[]) {
  mockHost.state = { kind: "visible", session: makeNearbySession() };
  mockHost.requests = requests;
}

beforeEach(() => {
  resetNearbyMocks();
  resetToastMock();
  mockHost.state = { kind: "idle" };
  mockHost.requests = [];
  mockHost.start.mockClear();
  mockHost.grant.mockClear();
  mockHost.stop.mockClear();
  mockHost.decide.mockReset();
  mockHost.decide.mockImplementation(async () => undefined);
});

describe("NearbyHostPanel (edge cases)", () => {
  it("disables the start button while advertising is starting", async () => {
    mockHost.state = { kind: "starting" };
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    expect(screen.getByText("Starting…")).toBeTruthy();
    await fireEvent.press(screen.getByText("Starting…"));
    expect(mockHost.start).not.toHaveBeenCalled();
  });

  it("cancels from the rationale and stops advertising on blur", async () => {
    mockHost.state = { kind: "rationale" };
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    await fireEvent.press(screen.getByText("Not now"));
    expect(mockHost.stop).toHaveBeenCalled();
  });

  it("retries start from the blocked state", async () => {
    mockHost.state = { kind: "blocked", reason: "permissionDenied" };
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    await fireEvent.press(screen.getByText("Try again"));
    expect(mockHost.start).toHaveBeenCalledTimes(1);
  });

  it("says no one has asked yet", async () => {
    visible([]);
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    expect(screen.getByText(/No one yet/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Stop"));
    expect(mockHost.stop).toHaveBeenCalled();
  });

  it("labels a child's device, anonymous and guest requests, and answered ones", async () => {
    visible([
      makeNearbyRequest({ id: "r-dev", requester: "device", displayName: "ignored" }),
      makeNearbyRequest({ id: "r-anon", requester: "account", displayName: null }),
      makeNearbyRequest({ id: "r-guest", requester: "guest", displayName: "Omar" }),
      makeNearbyRequest({ id: "r-done", displayName: "Zaid", status: "accepted" }),
    ]);
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    expect(screen.getByText("Your child's phone")).toBeTruthy();
    expect(screen.queryByText("ignored")).toBeNull();
    expect(screen.getByText("Someone nearby")).toBeTruthy();
    expect(screen.getByText("Guest")).toBeTruthy();
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(screen.getAllByText("Accept")).toHaveLength(3);
  });

  it("shows each request's code (spelled for screen readers) and the compare hint", async () => {
    visible([
      makeNearbyRequest({ id: "r-a", requester: "device", verifyCode: "3815" }),
      makeNearbyRequest({ id: "r-b", requester: "device", verifyCode: "0472" }),
    ]);
    await renderWithTheme(<NearbyHostPanel circleId="c-1" childId="child-1" />);
    expect(screen.getByText(/Accept only a request whose code matches/)).toBeTruthy();
    expect(screen.getByText("Code 3815")).toBeTruthy();
    expect(screen.getByText("Code 0472")).toBeTruthy();
    expect(screen.getByLabelText("Request code 0 4 7 2")).toBeTruthy();
  });

  it("shows no code or hint for requests from an older server", async () => {
    visible([makeNearbyRequest({ displayName: "Yusuf" })]);
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    expect(screen.queryByText(/Accept only a request whose code matches/)).toBeNull();
    expect(screen.queryByText(/^Code /)).toBeNull();
  });

  it("declines without a success toast", async () => {
    visible([makeNearbyRequest({ displayName: "Yusuf" })]);
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    await fireEvent.press(screen.getByText("Decline"));
    await waitFor(() => expect(mockHost.decide).toHaveBeenCalledWith("r-1", "decline"));
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("confirms a linked child phone with its own toast", async () => {
    visible([makeNearbyRequest({ requester: "device" })]);
    await renderWithTheme(<NearbyHostPanel circleId="c-1" childId="child-1" />);
    await fireEvent.press(screen.getByText("Accept"));
    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith("Approved — the phone will link in a moment."),
    );
  });

  it("explains a failed decision and re-enables the row", async () => {
    mockHost.decide.mockRejectedValueOnce(new Error("offline"));
    visible([makeNearbyRequest({ displayName: "Yusuf" })]);
    await renderWithTheme(<NearbyHostPanel circleId="c-1" />);
    await fireEvent.press(screen.getByText("Accept"));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        "Couldn't reach the server. Check your connection and try again.",
      ),
    );
    expect(mockToast.success).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Accept"));
    expect(mockHost.decide).toHaveBeenCalledTimes(2);
  });
});
