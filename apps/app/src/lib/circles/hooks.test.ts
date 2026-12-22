import { ApiError } from "@munib-tracker/api-client";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { browsePublicKhatms, listJoinRequests } from "@/lib/circles/api";
import { makeJoinRequest, makePublicKhatm } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { settleQueries } from "@/test-support/query-client";

jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  browsePublicKhatms: jest.fn(),
  listJoinRequests: jest.fn(),
}));

import {
  CIRCLE_QUERY_RETRIES,
  circleKeys,
  shouldRetryCircleQuery,
  useJoinRequests,
  usePublicKhatms,
} from "./hooks";

const browse = jest.mocked(browsePublicKhatms);
const listRequests = jest.mocked(listJoinRequests);

beforeEach(() => {
  resetAuthMock();
  browse.mockReset();
  listRequests.mockReset();
});

const signIn = () =>
  setMockAuth({
    session: { accessToken: "tok", userId: "u-1" },
    isAuthenticated: true,
    isGuest: false,
  });

describe("shouldRetryCircleQuery", () => {
  it("never retries a 4xx answer (not a member, gone, forbidden, rate limited)", () => {
    for (const status of [400, 401, 403, 404, 409, 410, 429]) {
      expect(shouldRetryCircleQuery(0, new ApiError("x", status))).toBe(false);
    }
  });

  it("retries network failures and 5xx a bounded number of times", () => {
    for (const error of [new TypeError("Network request failed"), new ApiError("x", 503)]) {
      expect(shouldRetryCircleQuery(0, error)).toBe(true);
      expect(shouldRetryCircleQuery(CIRCLE_QUERY_RETRIES - 1, error)).toBe(true);
      expect(shouldRetryCircleQuery(CIRCLE_QUERY_RETRIES, error)).toBe(false);
    }
  });
});

describe("circleKeys", () => {
  it("scopes every account key under the user's root, so one invalidation refreshes all", () => {
    const root = circleKeys.root("u-1");
    const keys = [
      circleKeys.list("u-1"),
      circleKeys.detail("u-1", "c"),
      circleKeys.signals("u-1", "c", "2026-11-01", "2026-11-07"),
      circleKeys.khatm("u-1", "c", "k"),
      circleKeys.fardLog("u-1", "c"),
      circleKeys.nearbyRequests("u-1", "c", "s"),
      circleKeys.publicKhatms("u-1", "noor"),
      circleKeys.joinRequests("u-1", "c"),
    ];
    for (const key of keys) expect(key.slice(0, root.length)).toEqual([...root]);
  });

  it("keeps the child-device key off any account root (and its shape stable)", () => {
    expect(circleKeys.childDeviceSignals("kid", "a", "b")).toEqual([
      "circles",
      "child-device",
      "kid",
      "a",
      "b",
    ]);
    expect(circleKeys.root(undefined)).toEqual(["circles", "anon"]);
  });
});

describe("usePublicKhatms (D90)", () => {
  it("never asks the server for a guest — the list is for linked accounts", async () => {
    setMockAuth({ session: { accessToken: "guest-tok" }, isAuthenticated: false, isGuest: true });
    const { client, QueryWrapper } = createQueryWrapper();
    const { result } = await renderHook(() => usePublicKhatms(""), { wrapper: QueryWrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(browse).not.toHaveBeenCalled();
    await settleQueries(client);
  });

  it("pages through the list until the server says there is no next page", async () => {
    signIn();
    browse
      .mockResolvedValueOnce({ items: [makePublicKhatm()], nextPage: 1 })
      .mockResolvedValueOnce({ items: [makePublicKhatm({ circleId: "c-2" })], nextPage: null });
    const { client, QueryWrapper } = createQueryWrapper();
    const { result } = await renderHook(() => usePublicKhatms("noor"), { wrapper: QueryWrapper });

    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    expect(browse).toHaveBeenCalledWith("tok", { q: "noor", page: 0 });

    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(browse).toHaveBeenLastCalledWith("tok", { q: "noor", page: 1 });
    const ids = () =>
      result.current.data?.pages.flatMap((page) => page.items.map((i) => i.circleId));
    await waitFor(() => expect(ids()).toEqual(["c-pub", "c-2"]));
    expect(result.current.hasNextPage).toBe(false);
    await settleQueries(client);
  });
});

describe("useJoinRequests (D90)", () => {
  it("lists a circle's open requests", async () => {
    signIn();
    listRequests.mockResolvedValue([makeJoinRequest()]);
    const { client, QueryWrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useJoinRequests("c-1"), { wrapper: QueryWrapper });
    await waitFor(() => expect(result.current.data).toEqual([makeJoinRequest()]));
    expect(listRequests).toHaveBeenCalledWith("tok", "c-1");
    await settleQueries(client);
  });

  it("waits for a circle id", async () => {
    signIn();
    const { client, QueryWrapper } = createQueryWrapper();
    const { result } = await renderHook(() => useJoinRequests(undefined), {
      wrapper: QueryWrapper,
    });
    expect(result.current.fetchStatus).toBe("idle");
    expect(listRequests).not.toHaveBeenCalled();
    await settleQueries(client);
  });
});
