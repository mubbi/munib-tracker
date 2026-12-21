import { fireEvent, screen } from "@testing-library/react-native";

import type { NearbySessionPreview } from "@/lib/circles/api";
import type { NearbyJoinState, NearbyListItem } from "@/lib/nearby/machine";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import {
  makeNearbyPreview,
  mockNearbyNative,
  NEARBY_SESSION_ID,
  resetNearbyMocks,
} from "@/test-support/nearby";
import { resetRemoteConfig, setRemoteSwitches } from "@/test-support/remote-config";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/lib/nearby/native", () => require("@/test-support/nearby").nearbyNativeMock);
jest.mock("@/lib/nearby/permissions", () => require("@/test-support/nearby").nearbyPermissionsMock);
jest.mock("@/components/circles/account-gate", () => {
  const { Text } = require("react-native");
  return { CircleAccountGate: () => <Text>account gate</Text> };
});

const mockJoin = {
  state: { kind: "scanning" } as NearbyJoinState,
  items: [] as NearbyListItem[],
  selected: null as NearbySessionPreview | null,
  start: jest.fn(async () => undefined),
  grant: jest.fn(async () => undefined),
  select: jest.fn(),
  back: jest.fn(),
  confirm: jest.fn(async () => undefined),
  close: jest.fn(),
};
jest.mock("@/lib/nearby/use-nearby-join", () => ({
  ...jest.requireActual("@/lib/nearby/use-nearby-join"),
  useNearbyJoin: () => mockJoin,
}));

import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";

import { JoinNearbyButton, NearbyJoinSheet, showsFallback } from "./nearby-join-sheet";

const FALLBACK = "Can't find it? Use the code or scan the QR instead.";

beforeEach(() => {
  resetNearbyMocks();
  resetRemoteConfig();
  resetExpoRouterMock();
  resetAuthMock();
  mockJoin.state = { kind: "scanning" };
  mockJoin.items = [];
  mockJoin.selected = null;
  for (const fn of [
    mockJoin.start,
    mockJoin.grant,
    mockJoin.select,
    mockJoin.back,
    mockJoin.confirm,
    mockJoin.close,
  ]) {
    fn.mockClear();
  }
});

async function renderSheet(
  state: NearbyJoinState,
  {
    purpose = "member",
    onClose = jest.fn(),
  }: { purpose?: "member" | "child_link"; onClose?: jest.Mock } = {},
) {
  mockJoin.state = state;
  await renderWithTheme(<NearbyJoinSheet visible purpose={purpose} onClose={onClose} />);
  return { onClose };
}

function listItem(overrides: Partial<NearbyListItem> = {}): NearbyListItem {
  return {
    sessionId: NEARBY_SESSION_ID,
    rssi: -70,
    proximity: "near",
    preview: makeNearbyPreview(),
    ...overrides,
  };
}

describe("JoinNearbyButton", () => {
  it("is hidden while ops have nearby joining off (D85)", async () => {
    setRemoteSwitches({ nearby_join: false });
    await renderWithTheme(<JoinNearbyButton />);
    expect(screen.queryByText("Join nearby")).toBeNull();
  });

  it("opens the member sheet on press and closes it again", async () => {
    await renderWithTheme(<JoinNearbyButton />);
    // Closed sheet: the hook is told to stop (never scan behind a closed sheet).
    expect(mockJoin.close).toHaveBeenCalled();
    expect(mockJoin.start).not.toHaveBeenCalled();
    const button = screen.getByText("Join nearby");
    expect(screen.getByHintText("Find a circle on a phone next to you")).toBeTruthy();
    await fireEvent.press(button);
    expect(mockJoin.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Looking for circles nearby…")).toBeTruthy();
    await fireEvent.press(screen.getByText("Close"));
    expect(screen.queryByText("Looking for circles nearby…")).toBeNull();
  });

  it("uses the child label and no hint on the kids link screen", async () => {
    await renderWithTheme(<JoinNearbyButton purpose="child_link" />);
    expect(screen.getByText("Link with a parent's phone nearby")).toBeTruthy();
    expect(screen.queryByHintText("Find a circle on a phone next to you")).toBeNull();
  });

  it("renders nothing without the nearby module", async () => {
    mockNearbyNative.isNearbyAvailable.mockReturnValue(false);
    await renderWithTheme(<JoinNearbyButton purpose="child_link" />);
    expect(screen.queryByText("Link with a parent's phone nearby")).toBeNull();
  });
});

describe("NearbyJoinSheet steps", () => {
  it("shows a loading line and the fallback while idle", async () => {
    await renderSheet({ kind: "idle" });
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.getByText(FALLBACK)).toBeTruthy();
  });

  it("explains Bluetooth first: Continue grants, Not now dismisses", async () => {
    const { onClose } = await renderSheet({ kind: "rationale" });
    await fireEvent.press(screen.getByText("Continue"));
    expect(mockJoin.grant).toHaveBeenCalledTimes(1);
    mockJoin.close.mockClear();
    await fireEvent.press(screen.getByText("Not now"));
    expect(mockJoin.close).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("retries the preflight from a blocked state", async () => {
    await renderSheet({ kind: "blocked", reason: "permissionDenied" });
    expect(screen.getByText("Bluetooth permission needed")).toBeTruthy();
    mockJoin.start.mockClear();
    await fireEvent.press(screen.getByText("Try again"));
    expect(mockJoin.start).toHaveBeenCalledTimes(1);
  });

  it("lists rows for a child's phone with the link hint and type fallback name", async () => {
    mockJoin.items = [
      listItem({ preview: makeNearbyPreview({ circleName: "", circleType: "family" }) }),
    ];
    await renderSheet({ kind: "scanning" }, { purpose: "child_link" });
    expect(screen.getByText("Link nearby")).toBeTruthy();
    expect(screen.getByText("Looking for your parent's phone…")).toBeTruthy();
    expect(
      screen.getByText(
        'Ask your parent to open your profile, choose Nearby and tap "Make visible".',
      ),
    ).toBeTruthy();
    const row = screen.getByLabelText("Family, Family, Nearby");
    expect(row.props.accessibilityHint).toBe("Link this phone");
    expect(screen.getByText("Link this phone")).toBeTruthy();
    await fireEvent.press(row);
    expect(mockJoin.select).toHaveBeenCalledWith(NEARBY_SESSION_ID);
  });

  it("shows the type and distance under a member's row", async () => {
    mockJoin.items = [listItem({ proximity: "far" })];
    await renderSheet({ kind: "scanning" });
    expect(screen.getByText("Group khatm · Farther away")).toBeTruthy();
    expect(
      screen.getByLabelText("Ramadan khatm, Group khatm, Farther away").props.accessibilityHint,
    ).toBeUndefined();
  });

  it("says why scanning paused and searches again", async () => {
    await renderSheet({ kind: "paused", reason: "timeout" });
    expect(screen.getByText("Stopped looking after 10 minutes to save battery.")).toBeTruthy();
    expect(screen.getByText(FALLBACK)).toBeTruthy();
    mockJoin.close.mockClear();
    mockJoin.start.mockClear();
    await fireEvent.press(screen.getByText("Search again"));
    expect(mockJoin.close).toHaveBeenCalledTimes(1);
    expect(mockJoin.start).toHaveBeenCalledTimes(1);
  });

  it("waits on the host and cancels by restarting the scan", async () => {
    await renderSheet({
      kind: "waiting",
      sessionId: NEARBY_SESSION_ID,
      requestId: "r-1",
      requestToken: "tok",
    });
    expect(screen.getByText("Waiting for the host to accept…")).toBeTruthy();
    expect(screen.queryByText(FALLBACK)).toBeNull();
    // An older server sends no request code: nothing to compare.
    expect(screen.queryByText("Your request code")).toBeNull();
    mockJoin.start.mockClear();
    await fireEvent.press(screen.getByText("Cancel request"));
    expect(mockJoin.start).toHaveBeenCalledTimes(1);
  });

  it("shows the per-request code the host sees next to this request", async () => {
    await renderSheet({
      kind: "waiting",
      sessionId: NEARBY_SESSION_ID,
      requestId: "r-1",
      requestToken: "tok",
      verifyCode: "3815",
    });
    expect(screen.getByText("Your request code")).toBeTruthy();
    expect(screen.getByLabelText("Request code 3 8 1 5")).toBeTruthy();
    // The boxes are hidden from screen readers (the label above spells them).
    for (const digit of ["3", "8", "1", "5"]) {
      expect(screen.getByText(digit, { includeHiddenElements: true })).toBeTruthy();
    }
    expect(screen.getByText(/The host sees these digits next to your request/)).toBeTruthy();
  });

  it.each([
    ["declined", "The host declined this request."],
    ["expired", "This nearby invite has ended. Ask the host to make their phone visible again."],
  ] as const)("explains a %s request and offers to search again", async (kind, text) => {
    await renderSheet({ kind });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText(FALLBACK)).toBeTruthy();
    mockJoin.start.mockClear();
    await fireEvent.press(screen.getByText("Search again"));
    expect(mockJoin.start).toHaveBeenCalledTimes(1);
  });
});

describe("NearbyJoinSheet compare step", () => {
  const confirming = (
    error?: NonNullable<Extract<NearbyJoinState, { kind: "confirming" }>["error"]>,
  ) => ({ kind: "confirming", sessionId: NEARBY_SESSION_ID, error }) as NearbyJoinState;

  it("shows a loading line until the picked preview arrives", async () => {
    await renderSheet(confirming());
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.queryByText("They match")).toBeNull();
  });

  it("shows the member count and sends the typed name", async () => {
    mockJoin.selected = makeNearbyPreview({ memberCount: 3 });
    await renderSheet(confirming());
    expect(screen.getByText("3 members")).toBeTruthy();
    await fireEvent.press(screen.getByText("They match"));
    expect(mockJoin.confirm).toHaveBeenCalledWith("");
  });

  it("sends a child link without a name or member count", async () => {
    mockJoin.selected = makeNearbyPreview({ circleType: "family", memberCount: 4 });
    await renderSheet(confirming(), { purpose: "child_link" });
    expect(screen.queryByText("4 members")).toBeNull();
    expect(screen.queryByLabelText("Your name in this circle")).toBeNull();
    // A child's phone never needs an account, even for a family circle.
    expect(screen.queryByText("account gate")).toBeNull();
    await fireEvent.press(screen.getByText("They match"));
    expect(mockJoin.confirm).toHaveBeenCalledWith(undefined);
  });

  it("reads 'offline' as the connection line", async () => {
    mockJoin.selected = makeNearbyPreview();
    await renderSheet(confirming("offline"));
    expect(
      screen.getByText("Couldn't reach the server. Check your connection and try again."),
    ).toBeTruthy();
  });

  it("explains a mismatch and keeps 'They match' enabled", async () => {
    mockJoin.selected = makeNearbyPreview();
    await renderSheet(confirming("mismatch"));
    expect(
      screen.getByText(
        "Those digits belong to a different invite. Go back and pick the right circle.",
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText("They match"));
    expect(mockJoin.confirm).toHaveBeenCalledTimes(1);
  });

  it("disables 'They match' when already a member", async () => {
    mockJoin.selected = makeNearbyPreview();
    await renderSheet(confirming("alreadyMember"));
    expect(screen.getByText("You're already in this circle.")).toBeTruthy();
    await fireEvent.press(screen.getByText("They match"));
    expect(mockJoin.confirm).not.toHaveBeenCalled();
  });

  it("swaps the controls for the account gate when the server asks for an account", async () => {
    mockJoin.selected = makeNearbyPreview();
    await renderSheet(confirming("needsAccount"));
    expect(screen.getByText("Sign in with an account to join this circle.")).toBeTruthy();
    expect(screen.getByText("account gate")).toBeTruthy();
    expect(screen.queryByText("They match")).toBeNull();
  });

  it("gates a guest out of a partner circle up front", async () => {
    mockJoin.selected = makeNearbyPreview({ circleType: "partner", circleName: "Duo" });
    await renderSheet(confirming());
    expect(screen.getByText("Partner")).toBeTruthy();
    expect(screen.getByText("account gate")).toBeTruthy();
    expect(screen.queryByText("They match")).toBeNull();
  });

  it("lets a signed-in account join a partner circle", async () => {
    setMockAuth({ session: { accessToken: "tok" }, isGuest: false, isAuthenticated: true });
    mockJoin.selected = makeNearbyPreview({ circleType: "partner", circleName: "Duo" });
    await renderSheet(confirming());
    expect(screen.queryByText("account gate")).toBeNull();
    expect(screen.getByText("They match")).toBeTruthy();
  });

  it("locks both buttons while the request is sending", async () => {
    mockJoin.selected = makeNearbyPreview();
    await renderSheet({ kind: "requesting", sessionId: NEARBY_SESSION_ID });
    await fireEvent.press(screen.getByText("Sending…"));
    await fireEvent.press(screen.getByText("They don't match"));
    expect(mockJoin.confirm).not.toHaveBeenCalled();
    expect(mockJoin.back).not.toHaveBeenCalled();
  });
});

describe("NearbyJoinSheet joined", () => {
  it("names the circle and hides Close", async () => {
    mockJoin.selected = makeNearbyPreview({ circleName: "Ramadan khatm" });
    await renderSheet({
      kind: "joined",
      circleId: "c-1",
      circleType: "khatm_group",
      childLinked: false,
    });
    expect(screen.getByText("You've joined Ramadan khatm")).toBeTruthy();
    expect(screen.queryByText("Close")).toBeNull();
    await fireEvent.press(screen.getByText("Open"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/khatm-groups?circleId=c-1");
  });

  it("says the child's phone is linked and opens the kids shell", async () => {
    const { onClose } = await renderSheet(
      { kind: "joined", circleId: "c-fam", circleType: "family", childLinked: true },
      { purpose: "child_link" },
    );
    expect(screen.getByText("This phone is linked")).toBeTruthy();
    await fireEvent.press(screen.getByText("Open"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith("/kids");
  });

  it("only dismisses when the server returned no circle id", async () => {
    const { onClose } = await renderSheet({
      kind: "joined",
      circleId: null,
      circleType: "partner",
      childLinked: false,
    });
    expect(screen.getByText("You've joined ")).toBeTruthy();
    await fireEvent.press(screen.getByText("Open"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("showsFallback", () => {
  it.each([
    ["idle", true],
    ["rationale", true],
    ["blocked", true],
    ["scanning", true],
    ["paused", true],
    ["declined", true],
    ["expired", true],
    ["confirming", false],
    ["requesting", false],
    ["waiting", false],
    ["joined", false],
  ] as const)("%s → %s", (kind, expected) => {
    expect(showsFallback(kind)).toBe(expected);
  });
});
