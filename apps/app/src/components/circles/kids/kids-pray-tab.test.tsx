import { ApiError } from "@munib-tracker/api-client";
import { useQuery } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { DevicePrayTab, ParentPrayTab } from "@/components/circles/kids/kids-pray-tab";
import i18n from "@/i18n";
import { type CircleSignal, listChildSignals } from "@/lib/circles/api";
import {
  type ChildSessionMeta,
  setChildDayStatus,
  useChildSession,
} from "@/lib/circles/child-session";
import { useCircleSignals, useFardStatusLog } from "@/lib/circles/hooks";
import { ALL_FIVE, makeChildProfile, makeFardSignal } from "@/test-support/circles";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@tanstack/react-query", () => ({ useQuery: jest.fn() }));
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  listChildSignals: jest.fn(),
}));
jest.mock("@/lib/circles/child-session", () => ({
  useChildSession: jest.fn(),
  setChildDayStatus: jest.fn(async () => {}),
}));
jest.mock("@/lib/circles/hooks", () => ({
  circleKeys: jest.requireActual("@/lib/circles/hooks").circleKeys,
  useCircleSignals: jest.fn(),
  useFardStatusLog: jest.fn(),
}));

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

const TODAY = "2026-11-24";
const FROM = "2026-10-21";
const NONE = { fajr: false, dhuhr: false, asr: false, maghrib: false, isha: false };

type QueryOpts = { queryKey: unknown[]; queryFn: () => Promise<unknown>; enabled: boolean };

function session(token: string | null, days: ChildSessionMeta["days"] | undefined) {
  jest.mocked(useChildSession).mockReturnValue({
    status: "ready",
    token,
    meta:
      days === undefined
        ? null
        : { child: makeChildProfile(), linkedAt: "2026-11-01T00:00:00.000Z", days },
  } as ReturnType<typeof useChildSession>);
}

function serverSignals(data: CircleSignal[] | undefined) {
  jest.mocked(useQuery).mockReturnValue({ data } as ReturnType<typeof useQuery>);
}

function lastQueryOptions(): QueryOpts {
  const calls = jest.mocked(useQuery).mock.calls;
  return calls[calls.length - 1][0] as unknown as QueryOpts;
}

function checkboxes() {
  return screen.getAllByRole("checkbox");
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date(2026, 10, 24, 10, 0, 0), advanceTimers: true });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("DevicePrayTab", () => {
  it("reads the device's signals window with the child token", async () => {
    session("mtc_tok", {});
    serverSignals(undefined);
    jest.mocked(listChildSignals).mockResolvedValueOnce([]);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile()} />);

    const options = lastQueryOptions();
    expect(options.queryKey).toEqual(["circles", "child-device", "child-1", FROM, TODAY]);
    expect(options.enabled).toBe(true);
    await options.queryFn();
    expect(listChildSignals).toHaveBeenCalledWith("mtc_tok", "c-fam", FROM, TODAY);
  });

  it("doesn't query without a child token and starts from an empty day", async () => {
    session(null, undefined);
    serverSignals(undefined);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile()} />);
    expect(lastQueryOptions().enabled).toBe(false);
    expect(screen.getByText(t("kids.pray.stars", { count: 0 }))).toBeTruthy();
    expect(screen.getByText(t("kids.pray.hint"))).toBeTruthy();
  });

  it("prefers the device's own taps over the server copy", async () => {
    session("mtc_tok", { [TODAY]: { value: { ...NONE, fajr: true }, pending: true } });
    serverSignals([makeFardSignal("child-1", TODAY, { fajr: true, dhuhr: true, asr: true })]);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile()} />);
    expect(screen.getByText(t("kids.pray.stars", { count: 1 }))).toBeTruthy();
    expect(checkboxes()[0].props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true }),
    );
  });

  it("falls back to the server's statuses when the device has none for today", async () => {
    session("mtc_tok", {});
    serverSignals([makeFardSignal("child-1", TODAY, { fajr: true, dhuhr: true })]);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile()} />);
    expect(screen.getByText(t("kids.pray.stars", { count: 2 }))).toBeTruthy();
  });

  it("saves a toggled Salah on the device", async () => {
    session("mtc_tok", { [TODAY]: { value: { ...NONE, fajr: true }, pending: false } });
    serverSignals([]);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile()} />);
    await fireEvent.press(checkboxes()[1]);
    expect(setChildDayStatus).toHaveBeenCalledWith(TODAY, { ...NONE, fajr: true, dhuhr: true });
    await fireEvent.press(checkboxes()[0]);
    expect(setChildDayStatus).toHaveBeenLastCalledWith(TODAY, NONE);
  });

  it("celebrates all five and uses the learning hint for the youngest band", async () => {
    session("mtc_tok", { [TODAY]: { value: { ...ALL_FIVE }, pending: false } });
    serverSignals([]);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile({ ageBand: "learning" })} />);
    expect(screen.getByText(t("kids.pray.allFive"))).toBeTruthy();
    expect(screen.getByText(t("kids.pray.learningHint"))).toBeTruthy();
  });

  it("shows the calm consent-pending note", async () => {
    session("mtc_tok", {});
    serverSignals([]);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile({ consentPending: true })} />);
    expect(screen.getByText(t("kids.consentPending.title"))).toBeTruthy();
    expect(screen.getByText(t("kids.consentPending.body"))).toBeTruthy();
  });

  it("counts reward days from the device's days merged over the server's", async () => {
    session("mtc_tok", { "2026-11-23": { value: { ...ALL_FIVE }, pending: false } });
    serverSignals([
      makeFardSignal("child-1", "2026-11-22", ALL_FIVE),
      // Overridden by the device's own (all five) entry for that date.
      makeFardSignal("child-1", "2026-11-23", { fajr: true }),
    ]);
    await renderWithTheme(
      <DevicePrayTab child={makeChildProfile({ reward: { title: "Park trip", days: 5 } })} />,
    );
    expect(
      screen.getByText(t("family.reward.progress", { title: "Park trip", done: 2, target: 5 })),
    ).toBeTruthy();
    expect(screen.getByLabelText(t("a11yProgress.reward"))).toBeTruthy();
  });

  it("says when the reward is reached", async () => {
    session("mtc_tok", { [TODAY]: { value: { ...ALL_FIVE }, pending: false } });
    serverSignals(undefined);
    await renderWithTheme(
      <DevicePrayTab child={makeChildProfile({ reward: { title: "Ice cream", days: 1 } })} />,
    );
    expect(screen.getByText(t("family.reward.reached", { title: "Ice cream" }))).toBeTruthy();
  });

  it("has no reward card without a reward", async () => {
    session("mtc_tok", {});
    serverSignals([]);
    await renderWithTheme(<DevicePrayTab child={makeChildProfile()} />);
    expect(screen.queryByLabelText(t("a11yProgress.reward"))).toBeNull();
  });
});

describe("ParentPrayTab", () => {
  const toggle = jest.fn(async () => {});

  function parentSignals(data: CircleSignal[] | undefined) {
    jest.mocked(useCircleSignals).mockReturnValue({ data } as ReturnType<typeof useCircleSignals>);
    jest
      .mocked(useFardStatusLog)
      .mockReturnValue({ toggle } as unknown as ReturnType<typeof useFardStatusLog>);
  }

  it("shows today's statuses from the circle's signals window", async () => {
    parentSignals([makeFardSignal("child-1", TODAY, { fajr: true, asr: true, isha: true })]);
    await renderWithTheme(<ParentPrayTab child={makeChildProfile()} circleId="c-fam" />);
    expect(useCircleSignals).toHaveBeenCalledWith("c-fam", FROM, TODAY);
    expect(useFardStatusLog).toHaveBeenCalledWith("c-fam", FROM, TODAY);
    expect(screen.getByText(t("kids.pray.stars", { count: 3 }))).toBeTruthy();
  });

  it("starts empty while signals are still loading", async () => {
    parentSignals(undefined);
    await renderWithTheme(<ParentPrayTab child={makeChildProfile()} circleId="c-fam" />);
    expect(screen.getByText(t("kids.pray.stars", { count: 0 }))).toBeTruthy();
  });

  it("logs a tap through the optimistic log quietly", async () => {
    parentSignals([]);
    await renderWithTheme(<ParentPrayTab child={makeChildProfile()} circleId="c-fam" />);
    await fireEvent.press(checkboxes()[2]);
    await waitFor(() => expect(toggle).toHaveBeenCalledWith("child-1", TODAY, "asr"));
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("toasts the request failure when logging fails", async () => {
    parentSignals([]);
    toggle.mockRejectedValueOnce(new ApiError("down", 503));
    await renderWithTheme(<ParentPrayTab child={makeChildProfile()} circleId="c-fam" />);
    await fireEvent.press(checkboxes()[0]);
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t("uiFeedback.serverError")));
  });

  it("falls back to the generic action-failed copy for unknown errors", async () => {
    parentSignals([]);
    toggle.mockRejectedValueOnce(new Error("bug"));
    await renderWithTheme(<ParentPrayTab child={makeChildProfile()} circleId="c-fam" />);
    await fireEvent.press(checkboxes()[0]);
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t("uiFeedback.actionFailed")));
  });
});
