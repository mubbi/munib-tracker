import { fireEvent, screen } from "@testing-library/react-native";

import {
  KHATM_COMPLETION_DUA_ID,
  KhatmGroupView,
} from "@/components/circles/khatm/khatm-group-view";
import { useShareContentCard } from "@/hooks/use-share-content-card";
import i18n from "@/i18n";
import type { CircleDetail, KhatmDetail, KhatmPart } from "@/lib/circles/api";
import { startKhatmRound, updateKhatm } from "@/lib/circles/api";
import {
  makeCircleDetail,
  makeCircleMember,
  makeKhatmDetail,
  makeKhatmPart,
} from "@/test-support/circles";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

type Query<T> = { data: T | undefined; isLoading: boolean; isError: boolean; refetch: jest.Mock };
const query = <T,>(data: T | undefined, extra: Partial<Query<T>> = {}): Query<T> => ({
  data,
  isLoading: false,
  isError: false,
  refetch: jest.fn(),
  ...extra,
});

const mockState = {
  circle: query<CircleDetail>(undefined),
  khatms: query<KhatmDetail[]>(undefined),
  khatm: query<KhatmDetail>(undefined),
  patchPending: false,
  partsPending: false,
  dealPending: false,
  reciteAvailable: true,
};
const mockPartRun = jest.fn();
const mockDealRun = jest.fn();
const mockLaunch = jest.fn();
const mockUseKhatm = jest.fn();

jest.mock("@/lib/circles/hooks", () => ({
  useCircle: () => mockState.circle,
  useKhatms: () => mockState.khatms,
  useKhatm: (...args: unknown[]) => {
    mockUseKhatm(...args);
    return mockState.khatm;
  },
  useCircleMutation: (fn: (token: string, input: unknown) => Promise<unknown>) => ({
    mutateAsync: (input: unknown) => fn("tok", input),
    isPending: mockState.patchPending,
  }),
  useCircleAction: (fn: (token: string) => Promise<unknown>) => ({
    mutateAsync: () => fn("tok"),
    isPending: false,
  }),
}));
jest.mock("@/lib/circles/khatm-hooks", () => ({
  useKhatmPartMutation: () => ({ run: mockPartRun, isPending: mockState.partsPending }),
  useKhatmDealMutation: () => ({ run: mockDealRun, isPending: mockState.dealPending }),
}));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  updateKhatm: jest.fn(),
  startKhatmRound: jest.fn(),
}));
jest.mock("@/hooks/use-share-content-card", () => ({
  ...jest.requireActual("@/hooks/use-share-content-card"),
  useShareContentCard: jest.fn(),
}));
jest.mock("@/components/quran/quran-recite-launcher", () => ({
  useReciteAlongLauncher: () => ({
    available: mockState.reciteAvailable,
    launch: mockLaunch,
    sheet: null,
  }),
}));
jest.mock("@/components/quran/recite-along-button", () => {
  const { Text } = require("react-native");
  return {
    ReciteAlongButton: ({ passage }: { passage: { surah: number } }) => (
      <Text>{`recite-along ${passage.surah}`}</Text>
    ),
  };
});
jest.mock("@/components/circles/invite-panel", () => {
  const { Text } = require("react-native");
  return {
    InvitePanel: ({ shareTitle }: { shareTitle?: string }) => (
      <Text>{`invite-panel ${shareTitle ?? "untitled"}`}</Text>
    ),
  };
});
jest.mock("@/components/circles/my-membership-card", () => {
  const { Text } = require("react-native");
  return { MyMembershipCard: () => <Text>membership-card</Text> };
});
jest.mock("@/components/circles/khatm/khatm-grid", () => {
  const { Pressable, Text } = require("react-native");
  return {
    KhatmLegend: () => null,
    KhatmGrid: ({
      parts,
      onPressPart,
    }: {
      parts: KhatmPart[];
      onPressPart?: (part: KhatmPart) => void;
    }) =>
      onPressPart ? (
        parts.map((part) => (
          <Pressable key={part.partNo} accessibilityRole="button" onPress={() => onPressPart(part)}>
            <Text>{`grid-part ${part.partNo}`}</Text>
          </Pressable>
        ))
      ) : (
        <Text>grid-read-only</Text>
      ),
  };
});
jest.mock("@/components/circles/khatm/khatm-part-sheet", () => {
  const { Pressable, Text, View } = require("react-native");
  const button = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  );
  return {
    KhatmPartSheet: (props: {
      part: KhatmPart | null;
      onClose: () => void;
      onAction: (part: KhatmPart, action: string) => void;
      onAssign: (part: KhatmPart, memberId: string | null) => void;
      onReciteAlong?: (part: KhatmPart) => void;
    }) => {
      const { part } = props;
      if (!part) return null;
      return (
        <View testID="part-sheet">
          <Text>{`sheet-part ${part.partNo}`}</Text>
          {button("sheet-read", () => props.onAction(part, "read"))}
          {button("sheet-claim", () => props.onAction(part, "claim"))}
          {button("sheet-complete", () => props.onAction(part, "complete"))}
          {button("sheet-release", () => props.onAction(part, "release"))}
          {button("sheet-assign", () => props.onAssign(part, "m-2"))}
          {button("sheet-close", props.onClose)}
          {props.onReciteAlong ? button("sheet-recite", () => props.onReciteAlong?.(part)) : null}
        </View>
      );
    },
  };
});
jest.mock("@/components/confirm-dialog", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    ConfirmDialog: (props: {
      visible: boolean;
      title: string;
      message?: string;
      confirmLabel: string;
      onConfirm: () => Promise<void>;
      onClose: () => void;
    }) =>
      props.visible ? (
        <View testID="confirm-dialog">
          <Text>{props.title}</Text>
          <Text>{props.message}</Text>
          <Pressable accessibilityRole="button" onPress={() => void props.onConfirm()}>
            <Text>{`confirm: ${props.confirmLabel}`}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={props.onClose}>
            <Text>dialog-cancel</Text>
          </Pressable>
        </View>
      ) : null,
  };
});

const update = jest.mocked(updateKhatm);
const startRound = jest.mocked(startKhatmRound);
const share = jest.fn(async (_payload: unknown) => true);
const shareCard = (state: { sharing?: boolean; pending?: boolean } = {}) =>
  jest.mocked(useShareContentCard).mockReturnValue({
    share,
    isSharing: () => state.sharing ?? false,
    isGesturePending: () => state.pending ?? false,
    SnapshotHost: null,
  } as never);

const onLeft = jest.fn();
const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

/** Seeds a loaded circle + khatm (current member `m-me`, owner by default). */
function seed({
  circle = {},
  khatm = {},
}: {
  circle?: Partial<CircleDetail>;
  khatm?: Partial<KhatmDetail>;
} = {}) {
  const detail = makeKhatmDetail(khatm);
  mockState.circle = query(makeCircleDetail(circle));
  mockState.khatms = query([detail]);
  mockState.khatm = query(detail);
  return detail;
}

function renderView(khatmId?: string) {
  return renderWithTheme(<KhatmGroupView circleId="c-1" khatmId={khatmId} onLeft={onLeft} />);
}

const press = (text: string | RegExp) => fireEvent.press(screen.getByText(text));
const mine = (partNo: number, overrides: Partial<KhatmPart> = {}) =>
  makeKhatmPart(partNo, { assigneeMemberId: "m-me", status: "assigned", ...overrides });
const partsWith = (...overrides: KhatmPart[]) =>
  Array.from(
    { length: 30 },
    (_, i) => overrides.find((p) => p.partNo === i + 1) ?? makeKhatmPart(i + 1),
  );
// A plain (non-API) error classifies as offline (status 0).
const OFFLINE_ERROR = "You're offline. Please try again when you're connected.";

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 10, 15, 12, 0, 0) });
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetToastMock();
  Object.assign(mockState, {
    circle: query(undefined),
    khatms: query(undefined),
    khatm: query(undefined),
    patchPending: false,
    partsPending: false,
    dealPending: false,
    reciteAvailable: true,
  });
  mockPartRun.mockResolvedValue({ ok: true });
  mockDealRun.mockResolvedValue({ ok: true });
  update.mockResolvedValue({} as never);
  startRound.mockResolvedValue({} as never);
  share.mockResolvedValue(true);
  shareCard();
});

afterEach(() => jest.useRealTimers());

describe("KhatmGroupView loading and errors", () => {
  it.each([
    ["the circle", "circle"],
    ["the khatm list", "khatms"],
  ] as const)("shows the loader while %s loads", async (_name, key) => {
    seed();
    mockState[key] = { ...mockState[key], isLoading: true } as never;
    await renderView();
    expect(screen.getByLabelText("Loading…")).toBeTruthy();
  });

  it("shows the loader while the selected khatm loads", async () => {
    seed();
    mockState.khatm = query(undefined, { isLoading: true });
    await renderView();
    expect(screen.getByLabelText("Loading…")).toBeTruthy();
  });

  it("ignores a pending khatm query when there is no khatm to load", async () => {
    mockState.circle = query(makeCircleDetail());
    mockState.khatms = query([]);
    mockState.khatm = query(undefined, { isLoading: true, isError: true });
    await renderView();
    expect(screen.getByText("There's no khatm in this group yet.")).toBeTruthy();
    expect(mockUseKhatm).toHaveBeenCalledWith("c-1", undefined);
  });

  it("retries the circle and list (not the khatm) when the circle is missing", async () => {
    mockState.khatms = query(undefined);
    await renderView();
    await press("Try again");
    expect(mockState.circle.refetch).toHaveBeenCalledTimes(1);
    expect(mockState.khatms.refetch).toHaveBeenCalledTimes(1);
    expect(mockState.khatm.refetch).not.toHaveBeenCalled();
  });

  it("shows Retry when the circle request failed", async () => {
    seed();
    mockState.circle = { ...mockState.circle, isError: true };
    await renderView();
    expect(
      screen.getByText("Couldn't load this group. Check your connection and try again."),
    ).toBeTruthy();
  });

  it("also refetches the khatm when that request failed", async () => {
    seed();
    mockState.khatm = query(undefined, { isError: true });
    await renderView("k-1");
    await press("Try again");
    expect(mockState.khatm.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("KhatmGroupView summary", () => {
  it("picks the active khatm when none is requested and shows its summary", async () => {
    const detail = seed({
      circle: { name: "Family" },
      khatm: { intention: "For grandmother", round: 2, deadline: "2026-11-18" },
    });
    mockState.khatms = query([makeKhatmDetail({ id: "k-old", status: "completed" }), detail]);
    await renderView();
    expect(mockUseKhatm).toHaveBeenCalledWith("c-1", "k-1");
    expect(screen.getByText("Ramadan khatm")).toBeTruthy();
    expect(screen.getByText("Family")).toBeTruthy();
    expect(screen.getByTestId("khatm-intention").props.children).toBe("Intention: For grandmother");
    expect(screen.getByTestId("khatm-progress").props.children).toBe("0 of 30 done");
    expect(screen.getByText("Round 2 · 3 days left")).toBeTruthy();
  });

  it.each([
    ["2026-11-15", "Due today"],
    ["2026-11-10", "Deadline passed"],
    [null, "No deadline"],
  ])("describes a %p deadline as %p", async (deadline, label) => {
    seed({ khatm: { deadline } });
    await renderView();
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("notes a masjid tag", async () => {
    seed({ circle: { masjidOsmRef: "node/1" } });
    await renderView();
    expect(screen.getByText("No deadline · Tagged with a masjid")).toBeTruthy();
  });

  it("falls back to the circle's member id when the member list lacks me", async () => {
    seed({
      circle: {
        members: [makeCircleMember({ memberId: "m-me", isMe: false })],
      },
      khatm: { parts: partsWith(mine(2)) },
    });
    await renderView();
    expect(screen.getByTestId("khatm-my-part-2")).toBeTruthy();
  });
});

describe("KhatmGroupView for members and managers", () => {
  it("offers the manager tools: share, invite and a start button with no khatm", async () => {
    mockState.circle = query(makeCircleDetail());
    mockState.khatms = query([]);
    await renderView();
    expect(screen.getByText("invite-panel untitled")).toBeTruthy();
    await press("Start a khatm");
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/khatm-groups/new",
      params: { circleId: "c-1" },
    });
    expect(screen.queryByText("Share progress")).toBeNull();
  });

  it("hides the manager tools from a plain member", async () => {
    seed({ circle: { myRole: "member" } });
    await renderView();
    expect(screen.queryByText(/^invite-panel/)).toBeNull();
    expect(screen.getByText("membership-card")).toBeTruthy();
    expect(screen.getByText("Share progress")).toBeTruthy();
  });

  it("hides Start a khatm from a plain member", async () => {
    mockState.circle = query(makeCircleDetail({ myRole: "member" }));
    mockState.khatms = query([]);
    await renderView();
    expect(screen.queryByText("Start a khatm")).toBeNull();
  });

  it("passes the khatm title to the invite panel", async () => {
    seed();
    await renderView();
    expect(screen.getByText("invite-panel Ramadan khatm")).toBeTruthy();
  });
});

describe("KhatmGroupView my parts", () => {
  it("lists my unfinished parts with a stale note and a recite-along button", async () => {
    seed({
      khatm: {
        parts: partsWith(mine(1, { stale: true }), mine(2, { status: "done" })),
      },
    });
    await renderView();
    expect(screen.getByText("My parts")).toBeTruthy();
    expect(screen.getByTestId("khatm-my-part-1")).toBeTruthy();
    expect(screen.queryByTestId("khatm-my-part-2")).toBeNull();
    expect(
      screen.getByText(
        "No rush — if you can't finish it, you can give it back for someone else to read.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("recite-along 1")).toBeTruthy();
  });

  it("marks an assigned part as reading when I open it in the reader", async () => {
    seed({ khatm: { parts: partsWith(mine(3)) } });
    await renderView();
    await press("Read");
    expect(mockPartRun).toHaveBeenCalledWith({ partNo: 3, action: "reading" });
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "2", ayah: "253" },
    });
  });

  it("opens a part already being read without re-marking it", async () => {
    seed({ khatm: { parts: partsWith(mine(1, { status: "reading" })) } });
    await renderView();
    await press("Read");
    expect(mockPartRun).not.toHaveBeenCalled();
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "1", ayah: "1" },
    });
  });

  it("does nothing for a part outside the Qur'an and offers no recite-along", async () => {
    seed({ khatm: { parts: [...partsWith(), mine(31)] } });
    await renderView();
    expect(screen.queryByText(/^recite-along/)).toBeNull();
    await press("Read");
    expect(mockPartRun).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("completes a part and confirms with a toast", async () => {
    seed({ khatm: { parts: partsWith(mine(4)) } });
    await renderView();
    await press("Done");
    expect(mockPartRun).toHaveBeenCalledWith({ partNo: 4, action: "complete" });
    expect(mockToast.success).toHaveBeenCalledWith("Marked done. May Allah accept it.");
  });

  it("explains a failed completion", async () => {
    mockPartRun.mockResolvedValue({ ok: false, error: "conflict" });
    seed({ khatm: { parts: partsWith(mine(4)) } });
    await renderView();
    await press("Done");
    expect(mockToast.error).toHaveBeenCalledWith(
      "Someone else changed this part just now — the grid has been refreshed.",
    );
    expect(mockToast.success).not.toHaveBeenCalled();
  });
});

describe("KhatmGroupView part sheet", () => {
  async function openSheet(partNo = 5) {
    await renderView();
    await press(`grid-part ${partNo}`);
    expect(screen.getByText(`sheet-part ${partNo}`)).toBeTruthy();
  }

  it("claims a part from the sheet", async () => {
    seed();
    await openSheet();
    await press("sheet-claim");
    expect(mockPartRun).toHaveBeenCalledWith({ partNo: 5, action: "claim" });
    expect(mockToast.success).toHaveBeenCalledWith("It's yours. May Allah make it easy.");
    expect(screen.queryByTestId("part-sheet")).toBeNull();
  });

  it("releases a part without a success toast", async () => {
    seed();
    await openSheet();
    await press("sheet-release");
    expect(mockPartRun).toHaveBeenCalledWith({ partNo: 5, action: "release" });
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it("opens the reader from the sheet", async () => {
    seed();
    await openSheet(1);
    await press("sheet-read");
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "1", ayah: "1" },
    });
    expect(mockPartRun).not.toHaveBeenCalled();
  });

  it("assigns a part and reports a failed assignment", async () => {
    seed();
    await openSheet();
    await press("sheet-assign");
    expect(mockPartRun).toHaveBeenCalledWith({ partNo: 5, action: { assign: "m-2" } });
    expect(mockToast.error).not.toHaveBeenCalled();

    mockPartRun.mockResolvedValue({ ok: false, error: "forbidden" });
    await press("grid-part 5");
    await press("sheet-assign");
    expect(mockToast.error).toHaveBeenCalledWith("Only the organizers can do that.");
  });

  it("closes the sheet", async () => {
    seed();
    await openSheet();
    await press("sheet-close");
    expect(screen.queryByTestId("part-sheet")).toBeNull();
  });

  it("launches recite-along for the part's passage", async () => {
    seed();
    await openSheet(1);
    await press("sheet-recite");
    expect(mockLaunch).toHaveBeenCalledWith(expect.objectContaining({ surah: 1 }));
    expect(screen.queryByTestId("part-sheet")).toBeNull();
  });

  it("closes without launching for a part that has no passage", async () => {
    seed({ khatm: { parts: [...partsWith(), makeKhatmPart(31)] } });
    await openSheet(31);
    await press("sheet-recite");
    expect(mockLaunch).not.toHaveBeenCalled();
    expect(screen.queryByTestId("part-sheet")).toBeNull();
  });

  it("offers no recite-along where it is unavailable", async () => {
    mockState.reciteAvailable = false;
    seed();
    await openSheet();
    expect(screen.queryByText("sheet-recite")).toBeNull();
  });
});

describe("KhatmGroupView deadline decision", () => {
  const passed = { deadline: "2026-11-10", deadlinePassed: true };

  it("is not offered to plain members", async () => {
    seed({ circle: { myRole: "member" }, khatm: passed });
    await renderView();
    expect(screen.queryByText("The deadline has passed")).toBeNull();
  });

  it("extends a passed deadline by a week from today", async () => {
    seed({ khatm: passed });
    await renderView();
    expect(screen.getByText("The deadline has passed")).toBeTruthy();
    await press("Extend by 7 days");
    expect(update).toHaveBeenCalledWith("tok", "c-1", "k-1", { deadline: "2026-11-22" });
    expect(mockToast.success).toHaveBeenCalledWith("Deadline extended");
  });

  it("extends from a deadline still in the future", async () => {
    seed({ khatm: { deadline: "2026-11-20", deadlinePassed: true } });
    await renderView();
    await press("Extend by 7 days");
    expect(update).toHaveBeenCalledWith("tok", "c-1", "k-1", { deadline: "2026-11-27" });
  });

  it("extends from today when the server flags a khatm with no deadline", async () => {
    seed({ khatm: { deadline: null, deadlinePassed: true } });
    await renderView();
    await press("Extend by 7 days");
    expect(update).toHaveBeenCalledWith("tok", "c-1", "k-1", { deadline: "2026-11-22" });
  });

  it("explains a failed extension", async () => {
    update.mockRejectedValue(new Error("boom"));
    seed({ khatm: passed });
    await renderView();
    await press("Extend by 7 days");
    expect(mockToast.error).toHaveBeenCalledWith(OFFLINE_ERROR);
  });

  it("opens the remaining parts after confirming", async () => {
    seed({ khatm: passed });
    await renderView();
    await press("Open the remaining parts to everyone");
    expect(screen.getByText("Open the remaining parts?")).toBeTruthy();
    await press("confirm: Open the remaining parts to everyone");
    expect(update).toHaveBeenCalledWith("tok", "c-1", "k-1", { openRemainingParts: true });
    expect(mockToast.success).toHaveBeenCalledWith("Unfinished parts are open to everyone");
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
  });

  it("explains a failed open-remaining", async () => {
    update.mockRejectedValue(new Error("boom"));
    seed({ khatm: passed });
    await renderView();
    await press("Open the remaining parts to everyone");
    await press("confirm: Open the remaining parts to everyone");
    expect(mockToast.error).toHaveBeenCalledWith(OFFLINE_ERROR);
  });

  it("disables both choices while a change is saving", async () => {
    mockState.patchPending = true;
    seed({ khatm: passed });
    await renderView();
    expect(screen.getByRole("button", { name: "Extend by 7 days" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Open the remaining parts to everyone" }),
    ).toBeDisabled();
  });
});

describe("KhatmGroupView completed khatm", () => {
  const completed = { status: "completed" as const };

  it("links to the closing dua", async () => {
    seed({ khatm: completed });
    await renderView();
    expect(screen.getByText("Alhamdulillah — the khatm is complete")).toBeTruthy();
    await press("A dua to close with");
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/dua/detail/[id]",
      params: { id: KHATM_COMPLETION_DUA_ID },
    });
  });

  it("starts the next round after confirming", async () => {
    seed({ khatm: completed });
    await renderView();
    await press("Start another round");
    expect(screen.getByText("Start the next round?")).toBeTruthy();
    expect(screen.getByText("A new round begins for the whole group.")).toBeTruthy();
    await press("confirm: Start another round");
    expect(startRound).toHaveBeenCalledWith("tok", "c-1", "k-1");
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
  });

  it("explains a failed next round", async () => {
    startRound.mockRejectedValue(new Error("boom"));
    seed({ khatm: completed });
    await renderView();
    await press("Start another round");
    await press("confirm: Start another round");
    expect(mockToast.error).toHaveBeenCalledWith(OFFLINE_ERROR);
  });

  it("cancels the confirmation without acting", async () => {
    seed({ khatm: completed });
    await renderView();
    await press("Start another round");
    await press("dialog-cancel");
    expect(startRound).not.toHaveBeenCalled();
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
  });

  it("does not offer a next round to plain members", async () => {
    seed({ circle: { myRole: "member" }, khatm: completed });
    await renderView();
    expect(screen.queryByText("Start another round")).toBeNull();
  });
});

describe("KhatmGroupView round-robin deal", () => {
  const roundRobin = { assignmentMode: "round_robin" as const };

  it("deals the remaining parts after confirming", async () => {
    seed({ khatm: roundRobin });
    await renderView();
    expect(
      screen.getByText(
        "Some parts nobody has started yet can be shared out more evenly. Parts being read or already done stay where they are.",
      ),
    ).toBeTruthy();
    await press("Deal remaining parts");
    expect(screen.getByText("Deal out the remaining parts?")).toBeTruthy();
    await press("confirm: Deal remaining parts");
    expect(mockDealRun).toHaveBeenCalledTimes(1);
    expect(mockToast.success).toHaveBeenCalledWith("Parts dealt out");
  });

  it("explains a failed deal", async () => {
    mockDealRun.mockResolvedValue({ ok: false, error: "offline" });
    seed({ khatm: roundRobin });
    await renderView();
    await press("Deal remaining parts");
    await press("confirm: Deal remaining parts");
    expect(mockToast.error).toHaveBeenCalledWith(
      "You're offline. Please try again when you're connected.",
    );
  });

  it("waits for a second member before dealing", async () => {
    seed({
      circle: { members: [makeCircleMember({ memberId: "m-me", isMe: true, role: "owner" })] },
      khatm: roundRobin,
    });
    await renderView();
    expect(
      screen.getByText(
        "Parts stay open until someone else joins — then they're dealt out in turn. Invite people below.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Deal remaining parts")).toBeNull();
  });
});

describe("KhatmGroupView sharing", () => {
  it("shares a branded card and text carrying the khatm's own data", async () => {
    seed({
      circle: { name: "Family" },
      khatm: {
        intention: "For grandmother",
        round: 2,
        deadline: "2026-11-18",
        parts: partsWith(
          makeKhatmPart(1, { status: "done" }),
          makeKhatmPart(2, { status: "done" }),
        ),
      },
    });
    await renderView();
    await press("Share progress");
    const fields = {
      title: "Ramadan khatm",
      circleName: "Family",
      intentionLine: "Intention: For grandmother",
      progressLabel: "2 of 30 done",
      statusLine: "Round 2 · 3 days left",
    };
    expect(share).toHaveBeenCalledWith({
      message: expect.stringContaining(
        [
          "We're completing the Qur'an together on Munib Tracker.",
          "",
          "Ramadan khatm · Family",
          "Intention: For grandmother",
          "",
          "2 of 30 done",
          "Round 2 · 3 days left",
        ].join("\n"),
      ),
      sectionTitle: "Group khatm",
      contentLabel: "Ramadan khatm",
      filenameSlug: "group-khatm",
      shareKey: "group-khatm",
      content: { kind: "khatm", fraction: 2 / 30, ...fields },
    });
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("leaves out the intention line when there is none", async () => {
    seed();
    await renderView();
    await press("Share progress");
    const payload = share.mock.calls[0]?.[0] as { message: string; content: object };
    expect(payload.message).not.toContain("Intention");
    expect(payload.content).toMatchObject({ intentionLine: undefined, statusLine: "No deadline" });
  });

  it("asks for a re-tap on web and shows the spinner while sharing", async () => {
    shareCard({ pending: true, sharing: true });
    seed();
    await renderView();
    expect(screen.getByRole("button", { name: "Tap to share" })).toBeBusy();
  });

  it("explains a failed share", async () => {
    share.mockResolvedValue(false);
    seed();
    await renderView();
    await press("Share progress");
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't prepare the share card.");
  });
});

describe("KhatmGroupView on TV", () => {
  const onPlatform = usePlatformSwitch();

  it("is read-only: no actions, my parts, sheet, invite or membership card", async () => {
    onPlatform({ isTV: true });
    seed({
      khatm: {
        status: "completed",
        assignmentMode: "round_robin",
        deadline: "2026-11-10",
        deadlinePassed: true,
        parts: partsWith(mine(1)),
      },
    });
    await renderView();
    expect(screen.getByText("grid-read-only")).toBeTruthy();
    for (const text of [
      "Start another round",
      "The deadline has passed",
      "My parts",
      "Deal remaining parts",
      "Share progress",
      "membership-card",
    ]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(screen.queryByText(/^invite-panel/)).toBeNull();
  });

  it("does not offer Start a khatm on TV", async () => {
    onPlatform({ isTV: true });
    mockState.circle = query(makeCircleDetail());
    mockState.khatms = query([]);
    await renderView();
    expect(screen.getByText("There's no khatm in this group yet.")).toBeTruthy();
    expect(screen.queryByText("Start a khatm")).toBeNull();
  });
});

describe("KhatmGroupView public groups (D90)", () => {
  const onPublicPlatform = usePlatformSwitch();

  it("marks a public group with a badge", async () => {
    seed({ circle: { type: "khatm_group", visibility: "public" } });
    await renderView();
    expect(screen.getByText(t("khatmGroups.public.badge"))).toBeTruthy();
  });

  it("shows no badge for a private group", async () => {
    seed({ circle: { type: "khatm_group" } });
    await renderView();
    expect(screen.queryByText(t("khatmGroups.public.badge"))).toBeNull();
  });

  it("points managers at waiting requests", async () => {
    seed({ circle: { type: "khatm_group", visibility: "public", pendingJoinRequests: 3 } });
    await renderView();
    expect(screen.getByText(t("khatmGroups.requests.waiting", { count: 3 }))).toBeTruthy();
    await press(t("khatmGroups.requests.review"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/circles/manage",
      params: { circleId: "c-1" },
    });
  });

  it("never shows the requests banner to members", async () => {
    seed({
      circle: {
        type: "khatm_group",
        myRole: "member",
        visibility: "public",
        pendingJoinRequests: 3,
      },
    });
    await renderView();
    expect(screen.queryByTestId("khatm-join-requests-banner")).toBeNull();
  });

  it("shows no banner when nothing waits", async () => {
    seed({ circle: { type: "khatm_group", visibility: "public", pendingJoinRequests: 0 } });
    await renderView();
    expect(screen.queryByTestId("khatm-join-requests-banner")).toBeNull();
  });

  it("keeps the requests banner off TV, where circles are read-only", async () => {
    onPublicPlatform({ isTV: true });
    seed({ circle: { type: "khatm_group", visibility: "public", pendingJoinRequests: 3 } });
    await renderView();
    expect(screen.queryByTestId("khatm-join-requests-banner")).toBeNull();
  });
});
