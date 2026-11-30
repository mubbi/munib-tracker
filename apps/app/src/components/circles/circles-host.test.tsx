import type { PrayerStatus } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { CirclesHost } from "@/components/circles/circles-host";
import { ReconsentSheet } from "@/components/circles/reconsent-sheet";
import { useForegroundInterval } from "@/hooks/use-foreground-interval";
import { type CircleSummary, putFardStatus } from "@/lib/circles/api";
import {
  flushPendingChildStatuses,
  loadChildSession,
  refreshChildProfile,
  useChildSession,
} from "@/lib/circles/child-session";
import { useChildProfiles, useCircle, useCircleAuth, useCircles } from "@/lib/circles/hooks";
import { setChildSessionPrivacy } from "@/lib/sentry";
import { useTodayPrayers } from "@/stores/tracker-store";
import { makeChildProfile, makeCircleDetail, makeCircleMember } from "@/test-support/circles";
import { lastCallArgs } from "@/test-support/mock-calls";
import {
  mockRouter,
  resetExpoRouterMock,
  setMockPathname,
  setMockSearchParams,
} from "@/test-support/mocks/expo-router";
import { setPlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/hooks/use-foreground-interval", () => ({ useForegroundInterval: jest.fn() }));
jest.mock("@/lib/sentry", () => ({ setChildSessionPrivacy: jest.fn() }));
jest.mock("@/lib/circles/api", () => ({ putFardStatus: jest.fn() }));
jest.mock("@/lib/circles/child-session", () => ({
  flushPendingChildStatuses: jest.fn(async () => {}),
  loadChildSession: jest.fn(async () => {}),
  refreshChildProfile: jest.fn(async () => {}),
  useChildSession: jest.fn(),
}));
jest.mock("@/lib/circles/hooks", () => ({
  useChildProfiles: jest.fn(),
  useCircle: jest.fn(),
  useCircleAuth: jest.fn(),
  useCircles: jest.fn(),
}));
jest.mock("@/stores/tracker-store", () => ({ useTodayPrayers: jest.fn() }));
jest.mock("@/components/circles/reconsent-sheet", () => ({
  ReconsentSheet: jest.fn(
    ({
      circleId,
      pending,
      onDone,
    }: {
      circleId: string;
      pending: unknown[];
      onDone: () => void;
    }) => {
      const { Pressable: P, Text: T } = require("react-native");
      return (
        <P accessibilityRole="button" onPress={onDone}>
          <T>{`reconsent:${circleId}:${pending.length}`}</T>
        </P>
      );
    },
  ),
}));

const DEBOUNCE_MS = 4000;
const TODAY = "2026-11-24";
const NONE = { fajr: false, dhuhr: false, asr: false, maghrib: false, isha: false };

function childToken(token: string | null) {
  jest.mocked(useChildSession).mockReturnValue({
    status: "ready",
    token,
    meta: null,
  } as ReturnType<typeof useChildSession>);
}

function account(isAccount: boolean, token = "acct-tok") {
  jest
    .mocked(useCircleAuth)
    .mockReturnValue({ isAccount, token } as unknown as ReturnType<typeof useCircleAuth>);
}

function summary(overrides: Partial<CircleSummary>): CircleSummary {
  const { members: _members, ...rest } = makeCircleDetail({ type: "family", ...overrides });
  return rest;
}

function circles(data: CircleSummary[] | undefined) {
  jest.mocked(useCircles).mockReturnValue({ data } as ReturnType<typeof useCircles>);
}

function myMembership(shareFardStatus: boolean | null) {
  jest.mocked(useCircle).mockReturnValue({
    data:
      shareFardStatus == null
        ? undefined
        : makeCircleDetail({
            type: "family",
            myRole: "member",
            members: [makeCircleMember({ memberId: "m-me", isMe: true, shareFardStatus })],
          }),
  } as ReturnType<typeof useCircle>);
}

/** A new status object per render — like the real selector — with the given prayers. */
let todayStatus: Record<string, PrayerStatus> = {};
function prayed(status: Record<string, PrayerStatus>) {
  todayStatus = status;
}

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  childToken(null);
  account(false);
  circles(undefined);
  myMembership(null);
  jest
    .mocked(useChildProfiles)
    .mockReturnValue({ data: [] } as unknown as ReturnType<typeof useChildProfiles>);
  prayed({});
  jest
    .mocked(useTodayPrayers)
    .mockImplementation(() => ({ status: { ...todayStatus }, notes: {} }));
  jest.mocked(putFardStatus).mockResolvedValue(undefined as never);
});

describe("CirclesHost", () => {
  describe("on TV", () => {
    let restore: () => void = () => {};
    beforeEach(() => {
      restore = setPlatform({ isTV: true });
    });
    afterEach(() => restore());

    it("does nothing: no child session load and no circles effects", async () => {
      childToken("mtc_tok");
      account(true);
      setMockPathname("/settings");
      await renderWithTheme(<CirclesHost />);
      expect(loadChildSession).not.toHaveBeenCalled();
      expect(mockRouter.replace).not.toHaveBeenCalled();
      expect(useCircles).not.toHaveBeenCalled();
      expect(setChildSessionPrivacy).toHaveBeenCalledWith(true);
    });
  });

  it("loads the child session and stays idle for a guest", async () => {
    await renderWithTheme(<CirclesHost />);
    expect(loadChildSession).toHaveBeenCalledTimes(1);
    expect(setChildSessionPrivacy).toHaveBeenCalledWith(false);
    expect(useCircles).not.toHaveBeenCalled();
    expect(useForegroundInterval).not.toHaveBeenCalled();
  });

  describe("child device", () => {
    beforeEach(() => childToken("mtc_tok"));

    it("limits Sentry and sends a disallowed route back to kids mode", async () => {
      setMockPathname("/settings");
      await renderWithTheme(<CirclesHost />);
      expect(setChildSessionPrivacy).toHaveBeenCalledWith(true);
      expect(mockRouter.replace).toHaveBeenCalledWith("/kids");
      expect(useCircles).not.toHaveBeenCalled();
    });

    it("opens kids recite-along for the reader's practice of a curated surah", async () => {
      setMockPathname("/quran/practice/session");
      setMockSearchParams({ surah: "112" });
      await renderWithTheme(<CirclesHost />);
      expect(mockRouter.replace).toHaveBeenCalledWith("/kids/recite?surah=112");
    });

    it.each(["/kids", ""])("leaves an allowed or empty path (%j) alone", async (path) => {
      setMockPathname(path);
      await renderWithTheme(<CirclesHost />);
      expect(mockRouter.replace).not.toHaveBeenCalled();
    });

    it("refreshes the profile and retries pending pushes on resume only", async () => {
      setMockPathname("/kids");
      await renderWithTheme(<CirclesHost />);
      const [callback, interval, options] = lastCallArgs(jest.mocked(useForegroundInterval));
      expect(interval).toBeNull();
      expect(options).toEqual({ immediate: false });
      expect(refreshChildProfile).not.toHaveBeenCalled();
      callback();
      expect(refreshChildProfile).toHaveBeenCalledTimes(1);
      expect(flushPendingChildStatuses).toHaveBeenCalledTimes(1);
    });
  });

  describe("account", () => {
    beforeEach(() => account(true));

    it("reads circles without polling and renders nothing while they load", async () => {
      await renderWithTheme(<CirclesHost />);
      expect(useCircles).toHaveBeenCalledWith({ poll: false });
      expect(screen.toJSON()).toBeNull();
    });

    describe("parent consent watcher", () => {
      it("opens the re-consent sheet for transferred children until it's done", async () => {
        circles([
          summary({ id: "fam-1", myRole: "owner" }),
          summary({ id: "partner-1", type: "partner", myRole: "owner" }),
        ]);
        jest.mocked(useChildProfiles).mockReturnValue({
          data: [makeChildProfile({ consentPending: true }), makeChildProfile({ id: "child-2" })],
        } as unknown as ReturnType<typeof useChildProfiles>);
        await renderWithTheme(<CirclesHost />);

        expect(useChildProfiles).toHaveBeenCalledTimes(1);
        expect(useChildProfiles).toHaveBeenCalledWith("fam-1", { poll: false });
        expect(jest.mocked(ReconsentSheet)).toHaveBeenCalled();
        await fireEvent.press(screen.getByText("reconsent:fam-1:1"));
        expect(screen.queryByText("reconsent:fam-1:1")).toBeNull();
      });

      it("shows nothing when no child is waiting for consent", async () => {
        circles([summary({ id: "fam-1", myRole: "parent" })]);
        jest.mocked(useChildProfiles).mockReturnValue({
          data: undefined,
        } as unknown as ReturnType<typeof useChildProfiles>);
        await renderWithTheme(<CirclesHost />);
        expect(useChildProfiles).toHaveBeenCalledWith("fam-1", { poll: false });
        expect(jest.mocked(ReconsentSheet)).not.toHaveBeenCalled();
      });
    });

    it("does nothing for a family role that is neither parent nor member", async () => {
      circles([summary({ id: "fam-1", myRole: "admin" })]);
      await renderWithTheme(<CirclesHost />);
      expect(useChildProfiles).not.toHaveBeenCalled();
      expect(useCircle).not.toHaveBeenCalled();
    });

    describe("adult fard share", () => {
      beforeEach(async () => {
        jest.useFakeTimers({ now: new Date(2026, 10, 24, 10, 0, 0) });
        circles([summary({ id: "fam-1", myRole: "member" })]);
        await resetPreferences();
      });

      afterEach(async () => {
        jest.useRealTimers();
        await resetPreferences();
      });

      async function advance(ms = DEBOUNCE_MS) {
        await act(async () => {
          jest.advanceTimersByTime(ms);
        });
      }

      it("pushes today's five booleans after the debounce", async () => {
        myMembership(true);
        prayed({ fajr: "completed", dhuhr: "qaza", asr: "missed" });
        await renderWithTheme(<CirclesHost />);
        expect(useCircle).toHaveBeenCalledWith("fam-1", { poll: false });

        await advance(DEBOUNCE_MS - 1);
        expect(putFardStatus).not.toHaveBeenCalled();
        await advance(1);
        expect(putFardStatus).toHaveBeenCalledWith("acct-tok", "fam-1", {
          date: TODAY,
          ...NONE,
          fajr: true,
          dhuhr: true,
        });
      });

      it("doesn't resend the same value the same day, but does the next day", async () => {
        myMembership(true);
        prayed({ fajr: "completed" });
        const view = await renderWithTheme(<CirclesHost />);
        await advance();
        expect(putFardStatus).toHaveBeenCalledTimes(1);

        await view.rerender(<CirclesHost />);
        await advance();
        expect(putFardStatus).toHaveBeenCalledTimes(1);

        jest.setSystemTime(new Date(2026, 10, 25, 9, 0, 0));
        await view.rerender(<CirclesHost />);
        await advance();
        expect(putFardStatus).toHaveBeenCalledTimes(2);
        expect(putFardStatus).toHaveBeenLastCalledWith(
          "acct-tok",
          "fam-1",
          expect.objectContaining({ date: "2026-11-25", fajr: true }),
        );
      });

      it("sends again after a changed value", async () => {
        myMembership(true);
        prayed({ fajr: "completed" });
        const view = await renderWithTheme(<CirclesHost />);
        await advance();
        prayed({ fajr: "completed", dhuhr: "delayed" });
        await view.rerender(<CirclesHost />);
        await advance();
        expect(putFardStatus).toHaveBeenCalledTimes(2);
        expect(putFardStatus).toHaveBeenLastCalledWith(
          "acct-tok",
          "fam-1",
          expect.objectContaining({ fajr: true, dhuhr: true }),
        );
      });

      it("retries on the next change after an offline failure", async () => {
        myMembership(true);
        prayed({ fajr: "completed" });
        jest.mocked(putFardStatus).mockRejectedValueOnce(new TypeError("Failed to fetch"));
        const view = await renderWithTheme(<CirclesHost />);
        await advance();
        expect(putFardStatus).toHaveBeenCalledTimes(1);

        await view.rerender(<CirclesHost />);
        await advance();
        expect(putFardStatus).toHaveBeenCalledTimes(2);
      });

      it("cancels a pending push when unmounted", async () => {
        myMembership(true);
        prayed({ fajr: "completed" });
        const view = await renderWithTheme(<CirclesHost />);
        await view.unmount();
        await advance();
        expect(putFardStatus).not.toHaveBeenCalled();
      });

      it.each([
        ["sharing is off", false],
        ["the membership hasn't loaded", null],
      ] as const)("sends nothing when %s", async (_label, share) => {
        myMembership(share);
        prayed({ fajr: "completed" });
        await renderWithTheme(<CirclesHost />);
        await advance();
        expect(putFardStatus).not.toHaveBeenCalled();
      });

      it("sends nothing during an excused period", async () => {
        myMembership(true);
        prayed({ fajr: "completed" });
        await renderWithTheme(<CirclesHost />);
        // The theme provider re-hydrates preferences on mount, so seed them after it.
        await setPreferences({ activeExcusedReason: "hayd" });
        await advance();
        expect(putFardStatus).not.toHaveBeenCalled();
      });

      it("sends nothing before any Salah is logged", async () => {
        myMembership(true);
        prayed({ fajr: "pending" });
        await renderWithTheme(<CirclesHost />);
        await advance();
        expect(putFardStatus).not.toHaveBeenCalled();
      });
    });
  });
});
