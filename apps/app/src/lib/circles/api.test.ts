import * as gen from "@munib-tracker/api-client";
import { ApiError, WEB_COOKIE_SESSION_TOKEN } from "@munib-tracker/api-client";

import * as api from "./api";

/** Every generated circles endpoint becomes a `jest.fn`; the real helpers stay. */
jest.mock("@munib-tracker/api-client", () => {
  const actual = jest.requireActual("@munib-tracker/api-client");
  const out: Record<string, unknown> = { ...actual };
  for (const [name, value] of Object.entries(actual)) {
    if (
      /^circle\w*Controller|^groupKhatmController|^publicKhatmsController/.test(name) &&
      typeof value === "function"
    ) {
      out[name] = jest.fn();
    }
  }
  return out;
});

type Endpoint = keyof typeof gen;
const endpoints = gen as unknown as Record<Endpoint, jest.Mock>;
const endpoint = (name: Endpoint) => endpoints[name];

const RESULT = { sentinel: true };
const TOKEN = "tok";
const AUTH = { accessToken: TOKEN };
const CHILD = { accessToken: "mtc_kid", skipAuthRefresh: true };
const NO_REFRESH = { skipAuthRefresh: true };
const FIVE = { fajr: true, dhuhr: true, asr: false, maghrib: false, isha: false };

beforeEach(() => {
  for (const value of Object.values(gen)) {
    if (jest.isMockFunction(value)) value.mockReset().mockResolvedValue(RESULT);
  }
});

describe("circleErrorStatus / circleErrorCode", () => {
  it("reads the HTTP status of an ApiError, 0 for anything else", () => {
    expect(api.circleErrorStatus(new ApiError("x", 409))).toBe(409);
    expect(api.circleErrorStatus(new TypeError("Network request failed"))).toBe(0);
  });

  it.each([
    [
      "a string code",
      new ApiError("x", 403, { code: "CHILD_CONSENT_PENDING" }),
      "CHILD_CONSENT_PENDING",
    ],
    ["a non-string code", new ApiError("x", 403, { code: 7 }), null],
    ["a body without code", new ApiError("x", 403, { message: "no" }), null],
    ["a string body", new ApiError("x", 403, "forbidden"), null],
    ["no body", new ApiError("x", 403), null],
    ["a non-API error", new Error("boom"), null],
  ])("%s → %p", (_label, error, expected) => {
    expect(api.circleErrorCode(error)).toBe(expected);
  });
});

describe("account calls send the session bearer", () => {
  it("omits the bearer for web cookie sessions and missing tokens", async () => {
    await api.getCircle(WEB_COOKIE_SESSION_TOKEN, "c-1");
    await api.getCircle(undefined, "c-1");
    expect(endpoint("circlesControllerDetail").mock.calls).toEqual([
      ["c-1", {}],
      ["c-1", {}],
    ]);
  });

  it.each<[string, () => Promise<unknown>, Endpoint, unknown[]]>([
    [
      "createCircle",
      () => api.createCircle(TOKEN, { type: "family", name: "Home" }),
      "circlesControllerCreate",
      [{ type: "family", name: "Home" }, AUTH],
    ],
    ["getCircle", () => api.getCircle(TOKEN, "c-1"), "circlesControllerDetail", ["c-1", AUTH]],
    [
      "updateCircle",
      () => api.updateCircle(TOKEN, "c-1", { name: "New" }),
      "circlesControllerUpdate",
      ["c-1", { name: "New" }, AUTH],
    ],
    [
      "updateMyMembership",
      () => api.updateMyMembership(TOKEN, "c-1", { paused: true }),
      "circlesControllerUpdateMe",
      ["c-1", { paused: true }, AUTH],
    ],
    [
      "updateMemberRole",
      () => api.updateMemberRole(TOKEN, "c-1", "m-2", "admin"),
      "circlesControllerUpdateRole",
      ["c-1", "m-2", { role: "admin" }, AUTH],
    ],
    [
      "createInvite (defaults)",
      () => api.createInvite(TOKEN, "c-1"),
      "circlesControllerCreateInvite",
      ["c-1", {}, AUTH],
    ],
    [
      "createInvite",
      () => api.createInvite(TOKEN, "c-1", { role: "parent", maxUses: 2 }),
      "circlesControllerCreateInvite",
      ["c-1", { role: "parent", maxUses: 2 }, AUTH],
    ],
    [
      "previewInvite (encodes the code)",
      () => api.previewInvite(TOKEN, "AB/CD"),
      "circlesControllerPreviewInvite",
      ["AB%2FCD", AUTH],
    ],
    [
      "joinCircle",
      () => api.joinCircle(TOKEN, { code: "ABC" }),
      "circlesControllerJoin",
      [{ code: "ABC" }, AUTH],
    ],
    [
      "createChild",
      () =>
        api.createChild(TOKEN, "c-1", {
          nickname: "Ali",
          birthYear: 2018,
          parentalConsent: true,
          consentPolicyVersion: "v1",
        }),
      "circleChildrenControllerCreate",
      [
        "c-1",
        { nickname: "Ali", birthYear: 2018, parentalConsent: true, consentPolicyVersion: "v1" },
        AUTH,
      ],
    ],
    [
      "updateChild",
      () => api.updateChild(TOKEN, "c-1", "k-1", { nickname: "Zaid" }),
      "circleChildrenControllerUpdate",
      ["c-1", "k-1", { nickname: "Zaid" }, AUTH],
    ],
    [
      "createChildDeviceLink",
      () => api.createChildDeviceLink(TOKEN, "c-1", "k-1"),
      "circleChildrenControllerDeviceLink",
      ["c-1", "k-1", AUTH],
    ],
    [
      "graduateChild",
      () => api.graduateChild(TOKEN, { childToken: "mtc_kid" }),
      "circleChildSessionControllerGraduate",
      [{ childToken: "mtc_kid" }, AUTH],
    ],
    [
      "confirmChildConsent",
      () => api.confirmChildConsent(TOKEN, "c-1", "k-1", "v2"),
      "circleChildrenControllerConfirmConsent",
      ["c-1", "k-1", { parentalConsent: true, consentPolicyVersion: "v2" }, AUTH],
    ],
    [
      "putFardStatus",
      () => api.putFardStatus(TOKEN, "c-1", { date: "2026-11-24", ...FIVE }),
      "circleSignalsControllerPutFardStatus",
      ["c-1", { date: "2026-11-24", ...FIVE }, AUTH],
    ],
    [
      "putRestDay",
      () => api.putRestDay(TOKEN, "c-1", { date: "2026-11-24", memberId: "k-1" }),
      "circleSignalsControllerPutRestDay",
      ["c-1", { date: "2026-11-24", memberId: "k-1" }, AUTH],
    ],
    [
      "putGoalDone",
      () => api.putGoalDone(TOKEN, "c-1", "2026-11-24"),
      "circleSignalsControllerPutGoalDone",
      ["c-1", { date: "2026-11-24" }, AUTH],
    ],
    [
      "sendNudge",
      () => api.sendNudge(TOKEN, "c-1", "m-2", "dua"),
      "circleSignalsControllerNudge",
      ["c-1", { toMemberId: "m-2", kind: "dua" }, AUTH],
    ],
    [
      "createKhatm",
      () => api.createKhatm(TOKEN, "c-1", { title: "Ramadan" }),
      "groupKhatmControllerCreate",
      ["c-1", { title: "Ramadan" }, AUTH],
    ],
    [
      "getKhatm",
      () => api.getKhatm(TOKEN, "c-1", "kh-1"),
      "groupKhatmControllerDetail",
      ["c-1", "kh-1", AUTH],
    ],
    [
      "updateKhatm",
      () => api.updateKhatm(TOKEN, "c-1", "kh-1", { deadline: null }),
      "groupKhatmControllerUpdate",
      ["c-1", "kh-1", { deadline: null }, AUTH],
    ],
    [
      "startKhatmRound",
      () => api.startKhatmRound(TOKEN, "c-1", "kh-1"),
      "groupKhatmControllerNextRound",
      ["c-1", "kh-1", AUTH],
    ],
    [
      "dealKhatmParts",
      () => api.dealKhatmParts(TOKEN, "c-1", "kh-1"),
      "groupKhatmControllerDeal",
      ["c-1", "kh-1", AUTH],
    ],
    [
      "assignKhatmPart",
      () => api.assignKhatmPart(TOKEN, "c-1", "kh-1", 3, null),
      "groupKhatmControllerAssign",
      ["c-1", "kh-1", 3, { memberId: null }, AUTH],
    ],
    [
      "createNearbySession (defaults)",
      () => api.createNearbySession(TOKEN, "c-1"),
      "circleNearbyHostControllerCreate",
      ["c-1", {}, AUTH],
    ],
    [
      "createNearbySession",
      () => api.createNearbySession(TOKEN, "c-1", { childId: "k-1" }),
      "circleNearbyHostControllerCreate",
      ["c-1", { childId: "k-1" }, AUTH],
    ],
    [
      "listNearbyRequests",
      () => api.listNearbyRequests(TOKEN, "c-1", "s-1"),
      "circleNearbyHostControllerRequests",
      ["c-1", "s-1", AUTH],
    ],
    [
      "decideNearbyRequest (accept)",
      () => api.decideNearbyRequest(TOKEN, "c-1", "s-1", "r-1", "accept"),
      "circleNearbyHostControllerAccept",
      ["c-1", "s-1", "r-1", AUTH],
    ],
    [
      "decideNearbyRequest (decline)",
      () => api.decideNearbyRequest(TOKEN, "c-1", "s-1", "r-1", "decline"),
      "circleNearbyHostControllerDecline",
      ["c-1", "s-1", "r-1", AUTH],
    ],
    [
      "requestNearbyJoin (account)",
      () => api.requestNearbyJoin(TOKEN, "s-1", { matchCode: "1234" }),
      "circleNearbyJoinControllerRequest",
      ["s-1", { matchCode: "1234" }, AUTH],
    ],
  ])("%s returns the server answer", async (_label, call, name, args) => {
    await expect(call()).resolves.toBe(RESULT);
    expect(endpoint(name)).toHaveBeenCalledWith(...args);
  });

  it.each<[string, () => Promise<unknown>, Endpoint, unknown[]]>([
    [
      "deleteCircle",
      () => api.deleteCircle(TOKEN, "c-1"),
      "circlesControllerRemove",
      ["c-1", AUTH],
    ],
    ["leaveCircle", () => api.leaveCircle(TOKEN, "c-1"), "circlesControllerLeave", ["c-1", AUTH]],
    [
      "removeMember",
      () => api.removeMember(TOKEN, "c-1", "m-2"),
      "circlesControllerRemoveMember",
      ["c-1", "m-2", AUTH],
    ],
    [
      "revokeInvite",
      () => api.revokeInvite(TOKEN, "c-1", "i-1"),
      "circlesControllerRevokeInvite",
      ["c-1", "i-1", AUTH],
    ],
    [
      "deleteChild",
      () => api.deleteChild(TOKEN, "c-1", "k-1"),
      "circleChildrenControllerRemove",
      ["c-1", "k-1", AUTH],
    ],
    [
      "revokeChildDevice",
      () => api.revokeChildDevice(TOKEN, "c-1", "k-1"),
      "circleChildrenControllerRevokeDevice",
      ["c-1", "k-1", AUTH],
    ],
    [
      "clearSignal (own)",
      () => api.clearSignal(TOKEN, "c-1", "goal_done", "2026-11-24"),
      "circleSignalsControllerClear",
      ["c-1", "goal_done", "2026-11-24", undefined, AUTH],
    ],
    [
      "clearSignal (for a child)",
      () => api.clearSignal(TOKEN, "c-1", "rest_day", "2026-11-24", "k-1"),
      "circleSignalsControllerClear",
      ["c-1", "rest_day", "2026-11-24", { memberId: "k-1" }, AUTH],
    ],
    [
      "deleteKhatm",
      () => api.deleteKhatm(TOKEN, "c-1", "kh-1"),
      "groupKhatmControllerRemove",
      ["c-1", "kh-1", AUTH],
    ],
    [
      "endNearbySession",
      () => api.endNearbySession(TOKEN, "c-1", "s-1"),
      "circleNearbyHostControllerEnd",
      ["c-1", "s-1", AUTH],
    ],
  ])("%s resolves with nothing", async (_label, call, name, args) => {
    await expect(call()).resolves.toBeUndefined();
    expect(endpoint(name)).toHaveBeenCalledWith(...args);
  });
});

describe("list calls unwrap `items` and default to an empty list", () => {
  it.each<[string, (token: string) => Promise<unknown>, Endpoint, unknown[]]>([
    ["listCircles", (t) => api.listCircles(t), "circlesControllerList", [AUTH]],
    [
      "listInvites",
      (t) => api.listInvites(t, "c-1"),
      "circlesControllerListInvites",
      ["c-1", AUTH],
    ],
    [
      "listSignals",
      (t) => api.listSignals(t, "c-1", "2026-11-18", "2026-11-24"),
      "circleSignalsControllerList",
      ["c-1", { from: "2026-11-18", to: "2026-11-24" }, AUTH],
    ],
    ["listNudges", (t) => api.listNudges(t, "c-1"), "circleSignalsControllerNudges", ["c-1", AUTH]],
    ["listKhatms", (t) => api.listKhatms(t, "c-1"), "groupKhatmControllerList", ["c-1", AUTH]],
    [
      "listChildSignals (child token)",
      (t) => api.listChildSignals(t === TOKEN ? "mtc_kid" : t, "c-1", "2026-11-18", "2026-11-24"),
      "circleSignalsControllerList",
      ["c-1", { from: "2026-11-18", to: "2026-11-24" }, CHILD],
    ],
  ])("%s", async (_label, call, name, args) => {
    endpoint(name).mockResolvedValueOnce({ items: ["a", "b"] });
    await expect(call(TOKEN)).resolves.toEqual(["a", "b"]);
    expect(endpoint(name)).toHaveBeenCalledWith(...args);

    endpoint(name).mockResolvedValueOnce(undefined);
    await expect(call(TOKEN)).resolves.toEqual([]);
  });

  it("listChildren returns the array, or an empty list when the body is empty", async () => {
    endpoint("circleChildrenControllerList").mockResolvedValueOnce([{ id: "k-1" }]);
    await expect(api.listChildren(TOKEN, "c-1")).resolves.toEqual([{ id: "k-1" }]);
    expect(endpoint("circleChildrenControllerList")).toHaveBeenCalledWith("c-1", AUTH);

    endpoint("circleChildrenControllerList").mockResolvedValueOnce(undefined);
    await expect(api.listChildren(TOKEN, "c-1")).resolves.toEqual([]);
  });
});

describe("public khatms (D90)", () => {
  it.each<[string, Parameters<typeof api.browsePublicKhatms>[1], unknown]>([
    ["no query", undefined, {}],
    ["the first page and a blank search", { q: "   ", page: 0 }, {}],
    ["a trimmed search and a later page", { q: "  noor ", page: 2 }, { q: "noor", page: 2 }],
  ])("browsePublicKhatms sends only what narrows the list: %s", async (_label, query, params) => {
    const page = { items: [{ circleId: "c-1" }], nextPage: null };
    endpoint("publicKhatmsControllerBrowse").mockResolvedValueOnce(page);
    await expect(api.browsePublicKhatms(TOKEN, query)).resolves.toBe(page);
    expect(endpoint("publicKhatmsControllerBrowse")).toHaveBeenCalledWith(params, AUTH);
  });

  it.each<[api.PublicJoinResult, { displayName?: string } | undefined, unknown]>([
    ["joined", { displayName: "Umar" }, { displayName: "Umar" }],
    ["requested", undefined, {}],
  ])("joinPublicKhatm unwraps the %s result", async (result, input, body) => {
    endpoint("publicKhatmsControllerJoin").mockResolvedValueOnce({ result });
    await expect(api.joinPublicKhatm(TOKEN, "c-1", input)).resolves.toBe(result);
    expect(endpoint("publicKhatmsControllerJoin")).toHaveBeenCalledWith("c-1", body, AUTH);
  });

  it("cancelJoinRequest withdraws my request", async () => {
    await expect(api.cancelJoinRequest(TOKEN, "c-1")).resolves.toBeUndefined();
    expect(endpoint("publicKhatmsControllerCancel")).toHaveBeenCalledWith("c-1", AUTH);
  });

  it("listJoinRequests unwraps `items` and defaults to an empty list", async () => {
    endpoint("circleJoinRequestsControllerList").mockResolvedValueOnce({ items: [{ id: "r-1" }] });
    await expect(api.listJoinRequests(TOKEN, "c-1")).resolves.toEqual([{ id: "r-1" }]);
    expect(endpoint("circleJoinRequestsControllerList")).toHaveBeenCalledWith("c-1", AUTH);

    endpoint("circleJoinRequestsControllerList").mockResolvedValueOnce(undefined);
    await expect(api.listJoinRequests(TOKEN, "c-1")).resolves.toEqual([]);
  });

  it.each<[boolean, Endpoint]>([
    [true, "circleJoinRequestsControllerAccept"],
    [false, "circleJoinRequestsControllerDecline"],
  ])(
    "decideJoinRequest(accept: %p) → %s and returns the open requests left",
    async (accept, name) => {
      endpoint(name).mockResolvedValueOnce({ items: [{ id: "r-2" }] });
      await expect(api.decideJoinRequest(TOKEN, "c-1", "r-1", accept)).resolves.toEqual([
        { id: "r-2" },
      ]);
      expect(endpoint(name)).toHaveBeenCalledWith("c-1", "r-1", AUTH);

      endpoint(name).mockResolvedValueOnce(undefined);
      await expect(api.decideJoinRequest(TOKEN, "c-1", "r-1", accept)).resolves.toEqual([]);
    },
  );
});

describe("group khatm part transitions", () => {
  it.each<[api.KhatmPartAction, Endpoint]>([
    ["claim", "groupKhatmControllerClaim"],
    ["release", "groupKhatmControllerRelease"],
    ["reading", "groupKhatmControllerReading"],
    ["complete", "groupKhatmControllerComplete"],
  ])("%s → %s", async (action, name) => {
    await expect(api.transitionKhatmPart(TOKEN, "c-1", "kh-1", 4, action)).resolves.toBe(RESULT);
    expect(endpoint(name)).toHaveBeenCalledWith("c-1", "kh-1", 4, AUTH);
  });
});

describe("child-device and anonymous calls never use the account refresher", () => {
  it("redeems the QR link without auth", async () => {
    await expect(api.redeemChildLink("mtl_1")).resolves.toBe(RESULT);
    expect(endpoint("circleChildSessionControllerRedeem")).toHaveBeenCalledWith(
      { linkToken: "mtl_1" },
      NO_REFRESH,
    );
  });

  it("reads and writes the child's own data with the scoped token", async () => {
    await expect(api.getChildMe("mtc_kid")).resolves.toBe(RESULT);
    expect(endpoint("circleChildSessionControllerMe")).toHaveBeenCalledWith(CHILD);

    const input = { date: "2026-11-24", ...FIVE };
    await expect(api.putChildFardStatus("mtc_kid", "c-1", input)).resolves.toBe(RESULT);
    expect(endpoint("circleSignalsControllerPutFardStatus")).toHaveBeenCalledWith(
      "c-1",
      input,
      CHILD,
    );
  });

  it("previews a nearby session anonymously", async () => {
    await expect(api.previewNearbySession("s-1")).resolves.toBe(RESULT);
    expect(endpoint("circleNearbyJoinControllerPreview")).toHaveBeenCalledWith("s-1", NO_REFRESH);
  });

  it("asks to join anonymously from a child's device", async () => {
    await expect(api.requestNearbyJoin(null, "s-1", { matchCode: "1234" })).resolves.toBe(RESULT);
    expect(endpoint("circleNearbyJoinControllerRequest")).toHaveBeenCalledWith(
      "s-1",
      { matchCode: "1234" },
      NO_REFRESH,
    );
  });

  it("polls and cancels a nearby request with its one-time secret", async () => {
    await expect(api.nearbyRequestStatus("s-1", "r-1", "mtn_x")).resolves.toBe(RESULT);
    expect(endpoint("circleNearbyJoinControllerStatus")).toHaveBeenCalledWith(
      "s-1",
      "r-1",
      { requestToken: "mtn_x" },
      NO_REFRESH,
    );

    await expect(api.cancelNearbyRequest("s-1", "r-1", "mtn_x")).resolves.toBeUndefined();
    expect(endpoint("circleNearbyJoinControllerCancel")).toHaveBeenCalledWith(
      "s-1",
      "r-1",
      { requestToken: "mtn_x" },
      NO_REFRESH,
    );
  });
});
