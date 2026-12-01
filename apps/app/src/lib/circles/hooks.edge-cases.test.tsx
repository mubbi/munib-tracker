import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { settleQueries } from "@/test-support/query-client";

jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  listCircles: jest.fn(),
  getCircle: jest.fn(),
  listChildren: jest.fn(),
  listInvites: jest.fn(),
  listSignals: jest.fn(),
  listNudges: jest.fn(),
  listKhatms: jest.fn(),
  getKhatm: jest.fn(),
  previewInvite: jest.fn(),
  putFardStatus: jest.fn(),
}));

import * as api from "@/lib/circles/api";

const apiMocks = api as unknown as Record<keyof typeof api, jest.Mock>;

import { fardOn } from "./family";
import {
  CIRCLE_POLL_MS,
  circleKeys,
  useChildProfiles,
  useCircle,
  useCircleAction,
  useCircleAuth,
  useCircleInvites,
  useCircleMutation,
  useCircleNudges,
  useCircleSignals,
  useCircles,
  useFardStatusLog,
  useInvitePreview,
  useKhatm,
  useKhatms,
} from "./hooks";

const USER = "u-1";
const FROM = "2026-11-18";
const TO = "2026-11-24";

function signIn() {
  setMockAuth({
    session: { accessToken: "tok", userId: USER },
    isAuthenticated: true,
    isGuest: false,
  });
}

beforeEach(() => {
  resetAuthMock();
  signIn();
  for (const fn of Object.values(api)) {
    if (jest.isMockFunction(fn)) fn.mockReset().mockResolvedValue("data");
  }
});

function queryOptions(client: QueryClient, key: QueryKey) {
  return client.getQueryCache().find({ queryKey: key, exact: true })?.options;
}

describe("useCircleAuth", () => {
  it("fills in boot defaults the auth provider leaves out", async () => {
    setMockAuth({ isReady: undefined as unknown as boolean });
    const { result } = await renderHook(() => useCircleAuth());
    expect(result.current).toMatchObject({
      token: "tok",
      userId: USER,
      hasSession: true,
      isAccount: true,
      isGuest: false,
      sessionStatus: "idle",
      sessionError: null,
      isReady: true,
    });
    await expect(result.current.ensureSession()).resolves.toBe(true);
  });

  it("resolves the fallback ensureSession to false without a session", async () => {
    setMockAuth({ session: null });
    const { result } = await renderHook(() => useCircleAuth());
    expect(result.current.hasSession).toBe(false);
    expect(result.current.token).toBeUndefined();
    await expect(result.current.ensureSession()).resolves.toBe(false);
  });

  it("passes the provider's guest-session state through", async () => {
    const ensureSession = jest.fn(async () => true);
    const sessionError = { kind: "network" };
    setMockAuth({
      isReady: false,
      sessionStatus: "creating",
      sessionError,
      ensureSession,
    } as unknown as Parameters<typeof setMockAuth>[0]);
    const { result } = await renderHook(() => useCircleAuth());
    expect(result.current).toMatchObject({
      isReady: false,
      sessionStatus: "creating",
      sessionError,
    });
    expect(result.current.ensureSession).toBe(ensureSession);
  });
});

type QueryCase = {
  name: string;
  run: () => { data?: unknown };
  key: QueryKey;
  fn: keyof typeof api;
  args: unknown[];
  poll: boolean;
};

const QUERY_CASES: QueryCase[] = [
  {
    name: "useCircles",
    run: () => useCircles(),
    key: circleKeys.list(USER),
    fn: "listCircles",
    args: ["tok"],
    poll: true,
  },
  {
    name: "useCircle",
    run: () => useCircle("c-1"),
    key: circleKeys.detail(USER, "c-1"),
    fn: "getCircle",
    args: ["tok", "c-1"],
    poll: true,
  },
  {
    name: "useChildProfiles",
    run: () => useChildProfiles("c-1"),
    key: circleKeys.children(USER, "c-1"),
    fn: "listChildren",
    args: ["tok", "c-1"],
    poll: true,
  },
  {
    name: "useCircleInvites",
    run: () => useCircleInvites("c-1"),
    key: circleKeys.invites(USER, "c-1"),
    fn: "listInvites",
    args: ["tok", "c-1"],
    poll: false,
  },
  {
    name: "useCircleSignals",
    run: () => useCircleSignals("c-1", FROM, TO),
    key: circleKeys.signals(USER, "c-1", FROM, TO),
    fn: "listSignals",
    args: ["tok", "c-1", FROM, TO],
    poll: true,
  },
  {
    name: "useCircleNudges",
    run: () => useCircleNudges("c-1"),
    key: circleKeys.nudges(USER, "c-1"),
    fn: "listNudges",
    args: ["tok", "c-1"],
    poll: true,
  },
  {
    name: "useKhatms",
    run: () => useKhatms("c-1"),
    key: circleKeys.khatms(USER, "c-1"),
    fn: "listKhatms",
    args: ["tok", "c-1"],
    poll: true,
  },
  {
    name: "useKhatm",
    run: () => useKhatm("c-1", "kh-1"),
    key: circleKeys.khatm(USER, "c-1", "kh-1"),
    fn: "getKhatm",
    args: ["tok", "c-1", "kh-1"],
    poll: true,
  },
  {
    name: "useInvitePreview",
    run: () => useInvitePreview("ABC"),
    key: circleKeys.invitePreview(USER, "ABC"),
    fn: "previewInvite",
    args: ["tok", "ABC"],
    poll: false,
  },
];

describe("circle query hooks", () => {
  it.each(QUERY_CASES)("$name loads under its user-scoped key", async (c) => {
    const { client, QueryWrapper } = createQueryWrapper();
    const { result } = await renderHook(() => c.run(), { wrapper: QueryWrapper });
    await waitFor(() => expect(result.current.data).toBe("data"));
    expect(apiMocks[c.fn]).toHaveBeenCalledWith(...c.args);
    expect(queryOptions(client, c.key)).toMatchObject({
      refetchInterval: c.poll ? CIRCLE_POLL_MS : false,
      refetchIntervalInBackground: false,
      staleTime: 15_000,
    });
  });

  it.each([
    ["useCircle", () => useCircle(undefined), circleKeys.detail(USER, "")],
    ["useChildProfiles", () => useChildProfiles(undefined), circleKeys.children(USER, "")],
    ["useCircleInvites", () => useCircleInvites(undefined), circleKeys.invites(USER, "")],
    [
      "useCircleSignals",
      () => useCircleSignals(undefined, FROM, TO),
      circleKeys.signals(USER, "", FROM, TO),
    ],
    ["useCircleNudges", () => useCircleNudges(undefined), circleKeys.nudges(USER, "")],
    ["useKhatms", () => useKhatms(undefined), circleKeys.khatms(USER, "")],
    ["useKhatm (no khatm id)", () => useKhatm("c-1", undefined), circleKeys.khatm(USER, "c-1", "")],
    ["useKhatm (no ids)", () => useKhatm(undefined, undefined), circleKeys.khatm(USER, "", "")],
    ["useInvitePreview", () => useInvitePreview(undefined), circleKeys.invitePreview(USER, "")],
  ])("%s waits for its ids", async (_label, run, key) => {
    const { client, QueryWrapper } = createQueryWrapper();
    const { result } = await renderHook(() => run(), { wrapper: QueryWrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(queryOptions(client, key)?.enabled).toBe(false);
    expect(Object.values(api).some((fn) => jest.isMockFunction(fn) && fn.mock.calls.length)).toBe(
      false,
    );
  });

  it("stays idle when the caller disables it", async () => {
    const { client, QueryWrapper } = createQueryWrapper();
    await renderHook(() => useCircle("c-1", { enabled: false }), { wrapper: QueryWrapper });
    expect(queryOptions(client, circleKeys.detail(USER, "c-1"))?.enabled).toBe(false);
    expect(api.getCircle).not.toHaveBeenCalled();
  });

  it("lets the caller turn polling off", async () => {
    const { client, QueryWrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useCircles({ poll: false }), {
      wrapper: QueryWrapper,
    });
    await waitFor(() => expect(result.current.data).toBe("data"));
    expect(queryOptions(client, circleKeys.list(USER))?.refetchInterval).toBe(false);
  });

  it("stays idle without a session (scoped to the anonymous root)", async () => {
    setMockAuth({ session: null });
    const { client, QueryWrapper } = createQueryWrapper();
    await renderHook(() => useCircles(), { wrapper: QueryWrapper });
    expect(queryOptions(client, circleKeys.list(undefined))?.enabled).toBe(false);
    expect(api.listCircles).not.toHaveBeenCalled();
  });
});

describe("useCircleMutation / useCircleAction", () => {
  it("runs with the session token and refreshes the user's circles", async () => {
    const { client, QueryWrapper } = createQueryWrapper();
    const invalidate = jest.spyOn(client, "invalidateQueries");
    const fn = jest.fn(
      async (_token: api.CircleToken, vars: { code: string }) => `joined:${vars.code}`,
    );
    const { result } = await renderHook(() => useCircleMutation(fn), { wrapper: QueryWrapper });

    let value: unknown;
    await act(async () => {
      value = await result.current.mutateAsync({ code: "ABC" });
    });
    expect(value).toBe("joined:ABC");
    expect(fn).toHaveBeenCalledWith("tok", { code: "ABC" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: circleKeys.root(USER) });
    await settleQueries(client);
  });

  it("does not refresh when the mutation fails", async () => {
    const { client, QueryWrapper } = createQueryWrapper();
    const invalidate = jest.spyOn(client, "invalidateQueries");
    const { result } = await renderHook(
      () => useCircleAction(async () => Promise.reject(new Error("offline"))),
      { wrapper: QueryWrapper },
    );
    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow("offline");
    });
    expect(invalidate).not.toHaveBeenCalled();
    await settleQueries(client);
  });

  it("runs a variable-less action with the token", async () => {
    const { client, QueryWrapper } = createQueryWrapper();
    const fn = jest.fn(async (token: api.CircleToken) => `left:${token}`);
    const { result } = await renderHook(() => useCircleAction(fn), { wrapper: QueryWrapper });
    let value: unknown;
    await act(async () => {
      value = await result.current.mutateAsync();
    });
    expect(value).toBe("left:tok");
    await settleQueries(client);
  });
});

describe("useFardStatusLog without cached signals", () => {
  it("writes from an empty window and rolls back to the previous value", async () => {
    jest.mocked(api.putFardStatus).mockRejectedValueOnce(new Error("offline"));
    const { client, QueryWrapper } = createQueryWrapper();
    client.setQueryDefaults(["circles"], { gcTime: Number.POSITIVE_INFINITY });
    const key = circleKeys.signals(USER, "", FROM, TO);
    const { result } = await renderHook(() => useFardStatusLog(undefined, FROM, TO), {
      wrapper: QueryWrapper,
    });

    let error: unknown;
    await act(async () => {
      await result.current.toggle("kid-1", TO, "fajr").catch((e: unknown) => {
        error = e;
      });
    });
    expect(error).toBeInstanceOf(Error);
    expect(api.putFardStatus).toHaveBeenCalledWith(
      "tok",
      undefined,
      expect.objectContaining({ memberId: "kid-1", date: TO, fajr: true }),
    );
    expect(fardOn(client.getQueryData(key) ?? [], "kid-1", TO)).toMatchObject({ fajr: false });
    await settleQueries(client);
  });

  it("reapplies the rollback onto a window that was emptied mid-write", async () => {
    let rejectWrite: (error: Error) => void = () => {};
    jest.mocked(api.putFardStatus).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectWrite = reject;
        }),
    );
    const { client, QueryWrapper } = createQueryWrapper();
    client.setQueryDefaults(["circles"], { gcTime: Number.POSITIVE_INFINITY });
    const key = circleKeys.signals(USER, "c-1", FROM, TO);
    const { result } = await renderHook(() => useFardStatusLog("c-1", FROM, TO), {
      wrapper: QueryWrapper,
    });

    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = result.current.toggle("kid-1", TO, "isha").catch(() => {});
    });
    expect(fardOn(client.getQueryData(key) ?? [], "kid-1", TO)).toMatchObject({ isha: true });
    client.removeQueries({ queryKey: key, exact: true });
    await act(async () => {
      rejectWrite(new Error("offline"));
      await pending;
    });
    expect(fardOn(client.getQueryData(key) ?? [], "kid-1", TO)).toMatchObject({ isha: false });
    await settleQueries(client);
  });
});
