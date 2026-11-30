import { ApiError } from "@munib-tracker/api-client";
import type { ExcusedReason, PrayerStatus } from "@munib-tracker/shared/types";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { InvitePanel } from "@/components/circles/invite-panel";
import { MyMembershipCard } from "@/components/circles/my-membership-card";
import {
  PARTNER_EVIDENCE,
  PartnerCircleView,
} from "@/components/circles/partner/partner-circle-view";
import { useIshaToday } from "@/components/circles/partner/use-isha-today";
import i18n from "@/i18n";
import {
  type CircleDetail,
  type CircleSignal,
  clearSignal,
  type Nudge,
  putGoalDone,
  sendNudge,
} from "@/lib/circles/api";
import {
  useCircle,
  useCircleMutation,
  useCircleNudges,
  useCircleSignals,
} from "@/lib/circles/hooks";
import type { PartnerGoal } from "@/lib/circles/partner";
import { setPartnerGoal, usePartnerGoal } from "@/lib/circles/partner-goal-store";
import { useDayExcused, useTodayPrayers } from "@/stores/tracker-store";
import {
  makeCircleDetail,
  makeCircleMember,
  makeGoalDoneSignal,
  makeNudge,
} from "@/test-support/circles";
import { lastProps } from "@/test-support/mock-calls";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { setPlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/circles/invite-panel", () => ({
  InvitePanel: jest.fn(() => {
    const { Text } = require("react-native");
    return <Text>invite-panel</Text>;
  }),
}));
jest.mock("@/components/circles/my-membership-card", () => ({
  MyMembershipCard: jest.fn(() => {
    const { Text } = require("react-native");
    return <Text>my-membership</Text>;
  }),
}));
jest.mock("@/components/circles/partner/use-isha-today", () => ({ useIshaToday: jest.fn() }));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  clearSignal: jest.fn(),
  putGoalDone: jest.fn(),
  sendNudge: jest.fn(),
}));
jest.mock("@/lib/circles/hooks", () => ({
  useCircle: jest.fn(),
  useCircleMutation: jest.fn(),
  useCircleNudges: jest.fn(),
  useCircleSignals: jest.fn(),
}));
jest.mock("@/lib/circles/partner-goal-store", () => ({
  setPartnerGoal: jest.fn(async () => {}),
  useEnsurePartnerGoalsLoaded: jest.fn(() => true),
  usePartnerGoal: jest.fn(() => null),
}));
jest.mock("@/stores/tracker-store", () => ({
  useDayExcused: jest.fn(() => null),
  useTodayPrayers: jest.fn(() => ({ status: {}, notes: {} })),
}));

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

const TODAY = "2026-11-24";
const NOW = new Date(2026, 10, 24, 20, 0, 0);
const ISHA = new Date(2026, 10, 24, 18, 30, 0);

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

const ME = makeCircleMember({ memberId: "m-me", isMe: true, role: "owner", displayName: "Me" });
const ALI = makeCircleMember({
  memberId: "m-ali",
  displayName: "Ali",
  joinedAt: "2026-11-02T10:00:00.000Z",
});

function partnerCircle(overrides: Partial<CircleDetail> = {}): CircleDetail {
  return makeCircleDetail({ id: "c-p", type: "partner", members: [ME, ALI], ...overrides });
}

/** Mutations in render order: share, unshare, nudge — each runs the view's own API call. */
const pending = { share: false, unshare: false, nudge: false };
const ORDER = ["share", "unshare", "nudge"] as const;
let mutationCalls = 0;

function setup({
  circle = query<CircleDetail>({ data: partnerCircle() }),
  signals = query<CircleSignal[]>({ data: [] }),
  nudges = query<Nudge[]>({ data: [] }),
  goal = { kind: "quranPages", pages: 2 } as PartnerGoal | null,
  status = {} as Record<string, PrayerStatus>,
  dayExcused = null as ExcusedReason | null,
} = {}) {
  jest.mocked(useCircle).mockReturnValue(circle as unknown as ReturnType<typeof useCircle>);
  jest
    .mocked(useCircleSignals)
    .mockReturnValue(signals as unknown as ReturnType<typeof useCircleSignals>);
  jest
    .mocked(useCircleNudges)
    .mockReturnValue(nudges as unknown as ReturnType<typeof useCircleNudges>);
  jest.mocked(usePartnerGoal).mockReturnValue(goal);
  jest.mocked(useTodayPrayers).mockReturnValue({ status, notes: {} });
  jest.mocked(useDayExcused).mockReturnValue(dayExcused);
  return { circle, signals, nudges };
}

async function renderView() {
  const onLeft = jest.fn();
  await renderWithTheme(<PartnerCircleView circleId="c-p" onLeft={onLeft} />);
  return { onLeft };
}

function buttonState(label: string) {
  return screen.getByRole("button", { name: label }).props.accessibilityState;
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  pending.share = false;
  pending.unshare = false;
  pending.nudge = false;
  mutationCalls = 0;
  jest.mocked(useIshaToday).mockReturnValue({ now: NOW, isha: ISHA });
  jest.mocked(useCircleMutation).mockImplementation(((
    fn: (token: string, vars: unknown) => Promise<unknown>,
  ) => {
    const which = ORDER[mutationCalls++ % ORDER.length];
    return { mutateAsync: (vars: unknown) => fn("tok", vars), isPending: pending[which] };
  }) as unknown as typeof useCircleMutation);
  jest.mocked(putGoalDone).mockResolvedValue(makeGoalDoneSignal("m-me", TODAY));
  jest.mocked(clearSignal).mockResolvedValue(undefined as never);
  jest.mocked(sendNudge).mockResolvedValue(undefined as never);
});

afterEach(async () => {
  await resetPreferences();
});

describe("PartnerCircleView", () => {
  it("cites the two Sahih Muslim narrations by corpus number", () => {
    expect(PARTNER_EVIDENCE.map((ref) => ref.kind === "hadith" && ref.number)).toEqual([
      "6930",
      "6927",
    ]);
  });

  it("shows only the loader while the circle loads", async () => {
    setup({ circle: query({ isLoading: true }), signals: query(), nudges: query() });
    await renderView();
    expect(screen.getByLabelText(t("partnerCircle.loading"))).toBeTruthy();
    expect(screen.queryByText(t("partnerCircle.privacy.title"))).toBeNull();
  });

  it.each([
    ["a failed load", query<CircleDetail>({ isError: true, error: new ApiError("x", 500) })],
    ["a missing circle", query<CircleDetail>({ data: undefined })],
  ])("offers a retry for %s", async (_label, circle) => {
    setup({ circle });
    await renderView();
    expect(screen.getByText(t("partnerCircle.loadError"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("partnerCircle.retry")));
    expect(circle.refetch).toHaveBeenCalled();
  });

  it("reads this week's signals and renders the circle with invite and membership", async () => {
    setup({ signals: query({ data: [makeGoalDoneSignal("m-ali", TODAY)] }) });
    const { onLeft } = await renderView();

    expect(useCircleSignals).toHaveBeenCalledWith("c-p", "2026-11-18", TODAY);
    expect(useCircleNudges).toHaveBeenCalledWith("c-p");
    expect(screen.getByText(t("partnerCircle.dots.doneToday"))).toBeTruthy();
    expect(screen.queryByText(t("partnerCircle.waitingForPartner"))).toBeNull();
    expect(screen.getByText(t("partnerCircle.privacy.title"))).toBeTruthy();
    expect(screen.getByText(t("partnerCircle.evidence.title"))).toBeTruthy();
    expect(lastProps(jest.mocked(InvitePanel))).toEqual({
      circleId: "c-p",
      inviteRole: "member",
      shareKind: "partner",
      title: t("partnerCircle.invite.title"),
      hint: t("partnerCircle.invite.hint"),
    });
    expect(lastProps(jest.mocked(MyMembershipCard))).toEqual({
      circleId: "c-p",
      me: ME,
      showPause: true,
      onLeft,
    });
  });

  it("waits for a partner when I'm alone and hides the invite once the circle is full", async () => {
    setup({ circle: query({ data: partnerCircle({ members: [ME], memberCount: 5 }) }) });
    await renderView();
    expect(screen.getByText(t("partnerCircle.waitingForPartner"))).toBeTruthy();
    expect(screen.queryByText("invite-panel")).toBeNull();
  });

  it("says when signals failed instead of showing empty dots", async () => {
    const { signals } = setup({
      signals: query({ isError: true, error: new TypeError("Failed to fetch") }),
    });
    await renderView();
    expect(screen.getByText(t("uiFeedback.needsInternet"))).toBeTruthy();
    await fireEvent.press(screen.getByText(t("circles.common.retry")));
    expect(signals.refetch).toHaveBeenCalled();
  });

  it("keeps showing cached signals after a failed refetch", async () => {
    setup({
      signals: query({
        isError: true,
        error: new TypeError("Failed to fetch"),
        data: [makeGoalDoneSignal("m-ali", TODAY)],
      }),
    });
    await renderView();
    expect(screen.queryByText(t("uiFeedback.needsInternet"))).toBeNull();
    expect(screen.getByText(t("partnerCircle.dots.doneToday"))).toBeTruthy();
  });

  it("saves the private goal on this device only", async () => {
    setup({ goal: null });
    await renderView();
    await fireEvent.press(screen.getByText(t("partnerCircle.goal.save")));
    expect(setPartnerGoal).toHaveBeenCalledWith("c-p", { kind: "fard5" });
  });

  describe("sharing today", () => {
    it("shares 'done' for today and confirms", async () => {
      setup();
      await renderView();
      await fireEvent.press(screen.getByText(t("partnerCircle.today.share")));
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(t("partnerCircle.today.sharedToast")),
      );
      expect(putGoalDone).toHaveBeenCalledWith("tok", "c-p", TODAY);
    });

    it("toasts when sharing fails", async () => {
      setup();
      jest.mocked(putGoalDone).mockRejectedValueOnce(new Error("down"));
      await renderView();
      await fireEvent.press(screen.getByText(t("partnerCircle.today.share")));
      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(t("partnerCircle.today.error")),
      );
    });

    it("un-shares today's signal", async () => {
      setup({ signals: query({ data: [makeGoalDoneSignal("m-me", TODAY)] }) });
      await renderView();
      expect(screen.getByText(t("partnerCircle.today.shared"))).toBeTruthy();
      await fireEvent.press(screen.getByText(t("partnerCircle.today.unshare")));
      await waitFor(() =>
        expect(clearSignal).toHaveBeenCalledWith("tok", "c-p", "goal_done", TODAY),
      );
      expect(mockToast.error).not.toHaveBeenCalled();
    });

    it("toasts when un-sharing fails", async () => {
      setup({ signals: query({ data: [makeGoalDoneSignal("m-me", TODAY)] }) });
      jest.mocked(clearSignal).mockRejectedValueOnce(new Error("down"));
      await renderView();
      await fireEvent.press(screen.getByText(t("partnerCircle.today.unshare")));
      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(t("partnerCircle.today.error")),
      );
    });

    it.each(["share", "unshare"] as const)(
      "disables the share button while the %s request runs",
      async (which) => {
        pending[which] = true;
        setup();
        await renderView();
        expect(buttonState(t("partnerCircle.today.share"))).toEqual(
          expect.objectContaining({ disabled: true }),
        );
      },
    );

    it("hints that the fard5 goal looks met", async () => {
      setup({
        goal: { kind: "fard5" },
        status: {
          fajr: "completed",
          dhuhr: "completed",
          asr: "completed",
          maghrib: "completed",
          isha: "completed",
        },
      });
      await renderView();
      expect(screen.getByText(t("partnerCircle.today.looksMet"))).toBeTruthy();
    });

    it("notes when my sharing is paused", async () => {
      setup({
        circle: query({ data: partnerCircle({ members: [{ ...ME, paused: true }, ALI] }) }),
      });
      await renderView();
      expect(screen.getByText(t("partnerCircle.today.pausedNote"))).toBeTruthy();
    });

    it("treats a circle without my membership as not shared and not paused", async () => {
      setup({
        circle: query({ data: partnerCircle({ members: [ALI] }) }),
        signals: query({ data: [makeGoalDoneSignal("m-me", TODAY)] }),
      });
      await renderView();
      expect(screen.getByText(t("partnerCircle.today.share"))).toBeTruthy();
      expect(screen.queryByText(t("partnerCircle.today.pausedNote"))).toBeNull();
      expect(lastProps(jest.mocked(MyMembershipCard)).me).toBeUndefined();
    });
  });

  describe("received nudges and excused periods", () => {
    const reminderToday = makeNudge({
      id: "n-r",
      kind: "reminder",
      createdAt: new Date(2026, 10, 24, 19, 0, 0).toISOString(),
    });
    const duaToday = makeNudge({
      id: "n-d",
      kind: "dua",
      createdAt: new Date(2026, 10, 24, 9, 0, 0).toISOString(),
    });

    it("shows today's dua and the after-Isha reminder", async () => {
      setup({ nudges: query({ data: [reminderToday, duaToday] }) });
      await renderView();
      expect(screen.getByText(t("partnerCircle.received.duaToday"))).toBeTruthy();
      expect(screen.getByText(t("partnerCircle.received.reminder"))).toBeTruthy();
    });

    it("hides reminders on an excused day logged in the tracker", async () => {
      setup({ nudges: query({ data: [reminderToday, duaToday] }), dayExcused: "sick" });
      await renderView();
      expect(screen.queryByText(t("partnerCircle.received.reminder"))).toBeNull();
      expect(screen.getByText(t("partnerCircle.today.excusedNote"))).toBeTruthy();
    });

    it("hides reminders during an excused period from preferences", async () => {
      setup({ nudges: query({ data: [reminderToday] }) });
      await renderView();
      expect(screen.getByText(t("partnerCircle.received.reminder"))).toBeTruthy();
      // The theme provider re-hydrates preferences on mount, so seed them after it.
      await setPreferences({ activeExcusedReason: "travel" });
      expect(screen.queryByText(t("partnerCircle.received.reminder"))).toBeNull();
      expect(screen.getByText(t("partnerCircle.today.excusedNote"))).toBeTruthy();
    });
  });

  describe("nudging a partner", () => {
    it("sends a dua nudge, confirms and marks that slot sent", async () => {
      setup();
      await renderView();
      await fireEvent.press(screen.getByText(t("partnerCircle.nudge.makeDua")));
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(t("partnerCircle.nudge.duaSent")),
      );
      expect(sendNudge).toHaveBeenCalledWith("tok", "c-p", "m-ali", "dua");
      expect(buttonState(t("partnerCircle.nudge.makeDua"))).toEqual(
        expect.objectContaining({ disabled: true }),
      );
      expect(buttonState(t("partnerCircle.nudge.remind"))).not.toEqual(
        expect.objectContaining({ disabled: true }),
      );
    });

    it("explains an already-sent reminder and disables it for today", async () => {
      setup();
      jest.mocked(sendNudge).mockRejectedValueOnce(new ApiError("Too many", 429));
      await renderView();
      await fireEvent.press(screen.getByText(t("partnerCircle.nudge.remind")));
      await waitFor(() =>
        expect(mockToast.info).toHaveBeenCalledWith(t("partnerCircle.nudge.alreadyReminder")),
      );
      expect(buttonState(t("partnerCircle.nudge.remind"))).toEqual(
        expect.objectContaining({ disabled: true }),
      );
    });

    it.each([
      [new TypeError("Failed to fetch"), "partnerCircle.nudge.offline"],
      [new ApiError("down", 500), "partnerCircle.nudge.error"],
    ])("toasts a failed nudge (%s) and keeps it available", async (error, key) => {
      setup();
      jest.mocked(sendNudge).mockRejectedValueOnce(error);
      await renderView();
      await fireEvent.press(screen.getByText(t("partnerCircle.nudge.makeDua")));
      await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t(key)));
      expect(buttonState(t("partnerCircle.nudge.makeDua"))).not.toEqual(
        expect.objectContaining({ disabled: true }),
      );
    });
  });

  describe("on TV", () => {
    let restore: () => void = () => {};
    beforeEach(() => {
      restore = setPlatform({ isTV: true });
    });
    afterEach(() => restore());

    it("is read-only: no share, nudge, invite or membership controls", async () => {
      setup();
      await renderView();
      expect(screen.queryByText(t("partnerCircle.today.share"))).toBeNull();
      expect(screen.queryByText(t("partnerCircle.nudge.makeDua"))).toBeNull();
      expect(screen.queryByText("invite-panel")).toBeNull();
      expect(screen.queryByText("my-membership")).toBeNull();
      expect(screen.getByText(t("partnerCircle.privacy.title"))).toBeTruthy();
    });
  });
});
