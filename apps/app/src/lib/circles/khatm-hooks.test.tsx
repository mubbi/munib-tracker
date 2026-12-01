import { ApiError } from "@munib-tracker/api-client";
import { act, renderHook } from "@testing-library/react-native";

import { deferred } from "@/test-support/async";
import { makeCircleMember, makeKhatmDetail, makeKhatmPart } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { settleQueries } from "@/test-support/query-client";

jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  assignKhatmPart: jest.fn(),
  transitionKhatmPart: jest.fn(),
  dealKhatmParts: jest.fn(),
}));

import * as api from "@/lib/circles/api";

import { circleKeys } from "./hooks";
import { useKhatmDealMutation, useKhatmPartMutation } from "./khatm-hooks";

const USER = "u-1";
const KEY = circleKeys.khatm(USER, "c-1", "k-1");
const ME = "m-me";

beforeEach(() => {
  resetAuthMock();
  setMockAuth({ session: { accessToken: "tok", userId: USER }, isAuthenticated: true });
  jest.mocked(api.assignKhatmPart).mockReset();
  jest.mocked(api.transitionKhatmPart).mockReset();
  jest.mocked(api.dealKhatmParts).mockReset();
});

function setup(cached?: api.KhatmDetail) {
  const { client, QueryWrapper } = createQueryWrapper();
  client.setQueryDefaults(["circles"], { gcTime: Number.POSITIVE_INFINITY });
  if (cached) client.setQueryData(KEY, cached);
  const invalidate = jest.spyOn(client, "invalidateQueries");
  return { client, QueryWrapper, invalidate };
}

const detail = () =>
  makeKhatmDetail({
    id: "k-1",
    circleId: "c-1",
    partCount: 3,
    parts: [1, 2, 3].map((n) => makeKhatmPart(n)),
  });

describe("useKhatmPartMutation", () => {
  it("flips the part optimistically, then keeps the server's answer", async () => {
    const server = deferred<api.KhatmDetail>();
    jest.mocked(api.transitionKhatmPart).mockReturnValueOnce(server.promise);
    const { client, QueryWrapper, invalidate } = setup(detail());
    const { result } = await renderHook(() => useKhatmPartMutation("c-1", "k-1", ME), {
      wrapper: QueryWrapper,
    });

    let outcome: unknown;
    let run: Promise<unknown> = Promise.resolve();
    await act(async () => {
      run = result.current.run({ partNo: 2, action: "claim" }).then((r) => {
        outcome = r;
      });
    });
    expect(client.getQueryData<api.KhatmDetail>(KEY)?.parts[1]).toMatchObject({
      assigneeMemberId: ME,
      status: "assigned",
    });
    expect(api.transitionKhatmPart).toHaveBeenCalledWith("tok", "c-1", "k-1", 2, "claim");

    const answer = makeKhatmDetail({ id: "k-1", title: "From server" });
    await act(async () => {
      server.resolve(answer);
      await run;
    });
    expect(outcome).toEqual({ ok: true });
    expect(client.getQueryData(KEY)).toEqual(answer);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: circleKeys.root(USER) });
    await settleQueries(client);
  });

  it("assigns a part through the assign endpoint", async () => {
    const answer = detail();
    jest.mocked(api.assignKhatmPart).mockResolvedValueOnce(answer);
    const { client, QueryWrapper } = setup(detail());
    const { result } = await renderHook(() => useKhatmPartMutation("c-1", "k-1", ME), {
      wrapper: QueryWrapper,
    });
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.run({ partNo: 1, action: { assign: "m-2" } });
    });
    expect(outcome).toEqual({ ok: true });
    expect(api.assignKhatmPart).toHaveBeenCalledWith("tok", "c-1", "k-1", 1, "m-2");
    expect(api.transitionKhatmPart).not.toHaveBeenCalled();
    await settleQueries(client);
  });

  it("rolls back a lost race and reports a conflict", async () => {
    jest.mocked(api.transitionKhatmPart).mockRejectedValueOnce(new ApiError("taken", 409));
    const before = detail();
    const { client, QueryWrapper, invalidate } = setup(before);
    const { result } = await renderHook(() => useKhatmPartMutation("c-1", "k-1", ME), {
      wrapper: QueryWrapper,
    });
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.run({ partNo: 3, action: "claim" });
    });
    expect(outcome).toEqual({ ok: false, error: "conflict" });
    expect(client.getQueryData(KEY)).toEqual(before);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: circleKeys.root(USER) });
    await settleQueries(client);
  });

  it("reports an offline failure without touching an uncached grid", async () => {
    jest.mocked(api.transitionKhatmPart).mockRejectedValueOnce(new TypeError("Network failed"));
    const { client, QueryWrapper } = setup();
    const { result } = await renderHook(() => useKhatmPartMutation("c-1", "k-1", ME), {
      wrapper: QueryWrapper,
    });
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.run({ partNo: 1, action: "complete" });
    });
    expect(outcome).toEqual({ ok: false, error: "offline" });
    expect(client.getQueryData(KEY)).toBeUndefined();
    await settleQueries(client);
  });
});

describe("useKhatmDealMutation", () => {
  const members = [
    makeCircleMember({ memberId: "m-a", joinedAt: "2026-11-01T10:00:00.000Z" }),
    makeCircleMember({ memberId: "m-b", joinedAt: "2026-11-02T10:00:00.000Z" }),
  ];

  it("deals open parts optimistically and sends the deal", async () => {
    const server = deferred<api.KhatmDetail>();
    jest.mocked(api.dealKhatmParts).mockReturnValueOnce(server.promise);
    const { client, QueryWrapper } = setup(
      makeKhatmDetail({
        id: "k-1",
        circleId: "c-1",
        assignmentMode: "round_robin",
        partCount: 2,
        parts: [makeKhatmPart(1), makeKhatmPart(2)],
      }),
    );
    const { result } = await renderHook(() => useKhatmDealMutation("c-1", "k-1", members), {
      wrapper: QueryWrapper,
    });

    let run: Promise<unknown> = Promise.resolve();
    await act(async () => {
      run = result.current.run();
    });
    expect(api.dealKhatmParts).toHaveBeenCalledWith("tok", "c-1", "k-1");
    const assignees = client
      .getQueryData<api.KhatmDetail>(KEY)
      ?.parts.map((p) => p.assigneeMemberId)
      .sort();
    expect(assignees).toEqual(["m-a", "m-b"]);

    const answer = detail();
    await act(async () => {
      server.resolve(answer);
      await expect(run).resolves.toEqual({ ok: true });
    });
    expect(client.getQueryData(KEY)).toEqual(answer);
    // TanStack flushes observer updates on a later tick, so the hook re-renders
    // with the settled state only after the mutation promise has resolved.
    await settleQueries(client);
    expect(result.current.isPending).toBe(false);
  });
});
