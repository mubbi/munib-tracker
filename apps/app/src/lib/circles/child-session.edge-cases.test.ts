import { ApiError } from "@munib-tracker/api-client";
import { addDays } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";

import { deferred } from "@/test-support/async";
import { ALL_FIVE, makeChildProfile } from "@/test-support/circles";
import {
  mockGetSecureItem,
  mockSecureStore,
  resetSafeSecureStoreMock,
} from "@/test-support/mocks/safe-secure-store";

import * as api from "./api";
import {
  __resetChildSessionStoreForTests,
  CHILD_SESSION_META_KEY,
  CHILD_TOKEN_KEY,
  childSessionStore,
  clearChildSession,
  flushPendingChildStatuses,
  loadChildSession,
  refreshChildProfile,
  saveChildSession,
  setChildDayStatus,
  useChildSession,
  useIsChildDevice,
} from "./child-session";

jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
jest.mock("./api", () => ({
  ...jest.requireActual("./api"),
  getChildMe: jest.fn(),
  putChildFardStatus: jest.fn(),
}));

const mocked = jest.mocked(api);
const TOKEN = "mtc_abcdefghijklmnopqrstuvwx";
const DAY = "2026-11-24";
const NONE = { fajr: false, dhuhr: false, asr: false, maghrib: false, isha: false };

/** Fix "today" (Date only — promises and timers stay real). */
function setToday(date: string) {
  jest.useFakeTimers({
    doNotFake: ["nextTick", "setImmediate", "setTimeout", "setInterval", "queueMicrotask"],
  });
  jest.setSystemTime(new Date(`${date}T12:00:00`));
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetSafeSecureStoreMock();
  await AsyncStorage.clear();
  await clearChildSession();
  __resetChildSessionStoreForTests();
  setToday(DAY);
});

afterEach(() => {
  jest.useRealTimers();
});

const days = () => childSessionStore.getState().meta?.days ?? {};

describe("loadChildSession", () => {
  it("loads only once", async () => {
    await loadChildSession();
    mockSecureStore.set(CHILD_TOKEN_KEY, TOKEN);
    await loadChildSession();
    expect(childSessionStore.getState()).toMatchObject({ status: "ready", token: null });
    expect(mockGetSecureItem).toHaveBeenCalledTimes(1);
  });

  it("starts clean when the keychain read fails", async () => {
    await AsyncStorage.setItem(
      CHILD_SESSION_META_KEY,
      JSON.stringify({ child: makeChildProfile(), linkedAt: "x", days: {} }),
    );
    mockGetSecureItem.mockRejectedValueOnce(new Error("locked"));
    await loadChildSession();
    expect(childSessionStore.getState()).toMatchObject({
      status: "ready",
      token: null,
      meta: null,
    });
    expect(await AsyncStorage.getItem(CHILD_SESSION_META_KEY)).toBeNull();
  });

  it("drops a token whose profile meta is gone", async () => {
    mockSecureStore.set(CHILD_TOKEN_KEY, TOKEN);
    await loadChildSession();
    expect(childSessionStore.getState().token).toBeNull();
    expect(mockSecureStore.has(CHILD_TOKEN_KEY)).toBe(false);
  });

  it.each([
    ["unparseable JSON", "{not json"],
    ["a profile without an id", JSON.stringify({ child: { circleId: "c" }, days: {} })],
    ["a profile without a circle", JSON.stringify({ child: { id: "k" }, days: {} })],
    ["no profile", JSON.stringify({ days: {} })],
  ])("ignores stored meta with %s", async (_label, raw) => {
    mockSecureStore.set(CHILD_TOKEN_KEY, TOKEN);
    await AsyncStorage.setItem(CHILD_SESSION_META_KEY, raw);
    await loadChildSession();
    expect(childSessionStore.getState()).toMatchObject({ token: null, meta: null });
  });
});

describe("refreshChildProfile", () => {
  it("is revoked without a token", async () => {
    await expect(refreshChildProfile()).resolves.toBe("revoked");
    expect(mocked.getChildMe).not.toHaveBeenCalled();
  });

  it.each([
    [404, "revoked"],
    [401, "revoked"],
    [500, "offline"],
  ] as const)("maps HTTP %i to %s", async (status, outcome) => {
    mocked.getChildMe.mockRejectedValueOnce(new ApiError("x", status));
    await saveChildSession(TOKEN, makeChildProfile());
    await expect(refreshChildProfile()).resolves.toBe(outcome);
    expect(childSessionStore.getState().token).toBe(outcome === "revoked" ? null : TOKEN);
  });

  it("stays offline (and linked) on a network failure", async () => {
    mocked.getChildMe.mockRejectedValueOnce(new TypeError("Network request failed"));
    await saveChildSession(TOKEN, makeChildProfile());
    await expect(refreshChildProfile()).resolves.toBe("offline");
    expect(childSessionStore.getState().token).toBe(TOKEN);
  });

  it("keeps the queue while consent is still pending", async () => {
    mocked.putChildFardStatus.mockRejectedValueOnce(new TypeError("offline"));
    await saveChildSession(TOKEN, makeChildProfile());
    await setChildDayStatus(DAY, ALL_FIVE);
    mocked.putChildFardStatus.mockClear();

    mocked.getChildMe.mockResolvedValueOnce(makeChildProfile({ consentPending: true }));
    await expect(refreshChildProfile()).resolves.toBe("ok");
    expect(mocked.putChildFardStatus).not.toHaveBeenCalled();
    expect(days()[DAY]?.pending).toBe(true);
    expect(childSessionStore.getState().meta?.child.consentPending).toBe(true);
  });

  it("refreshes without a queue to upload", async () => {
    await saveChildSession(TOKEN, makeChildProfile());
    mocked.getChildMe.mockResolvedValueOnce(makeChildProfile({ nickname: "Zaid" }));
    await expect(refreshChildProfile()).resolves.toBe("ok");
    expect(childSessionStore.getState().meta?.child.nickname).toBe("Zaid");
    expect(mocked.putChildFardStatus).not.toHaveBeenCalled();
  });

  it("tolerates a token without cached profile meta", async () => {
    childSessionStore.setState({ status: "ready", token: TOKEN, meta: null });
    mocked.getChildMe.mockResolvedValueOnce(makeChildProfile());
    await expect(refreshChildProfile()).resolves.toBe("ok");
    expect(childSessionStore.getState().meta).toBeNull();
    expect(mocked.putChildFardStatus).not.toHaveBeenCalled();
  });
});

/**
 * A flush that finds nothing to do settles synchronously and leaves the
 * module's in-flight guard set, so these run against a fresh module copy
 * (see the bug report for `flushPendingChildStatuses`).
 */
function loadFresh() {
  let subject!: typeof import("./child-session");
  let freshApi!: jest.Mocked<typeof api>;
  jest.isolateModules(() => {
    freshApi = require("./api");
    subject = require("./child-session");
  });
  return { subject, put: freshApi.putChildFardStatus };
}

describe("flushPendingChildStatuses without a linked session", () => {
  it("does nothing", async () => {
    const { subject, put } = loadFresh();
    await subject.flushPendingChildStatuses();
    expect(put).not.toHaveBeenCalled();
  });

  it("ignores a tap", async () => {
    const { subject, put } = loadFresh();
    await subject.setChildDayStatus(DAY, ALL_FIVE);
    expect(subject.childSessionStore.getState().meta).toBeNull();
    expect(put).not.toHaveBeenCalled();
  });
});

describe("flushPendingChildStatuses", () => {
  it("shares one in-flight flush between callers", async () => {
    const put = deferred<api.CircleSignal>();
    mocked.putChildFardStatus.mockReturnValueOnce(put.promise);
    await saveChildSession(TOKEN, makeChildProfile());
    childSessionStore.setState({
      meta: {
        ...(childSessionStore.getState().meta as NonNullable<
          ReturnType<typeof childSessionStore.getState>["meta"]
        >),
        days: { [DAY]: { value: ALL_FIVE, pending: true } },
      },
    });
    const first = flushPendingChildStatuses();
    const second = flushPendingChildStatuses();
    expect(second).toBe(first);
    put.resolve({} as api.CircleSignal);
    await first;
    expect(mocked.putChildFardStatus).toHaveBeenCalledTimes(1);
    expect(days()[DAY]?.pending).toBe(false);
  });

  it("only uploads days that are still pending", async () => {
    mocked.putChildFardStatus.mockResolvedValue({} as api.CircleSignal);
    await saveChildSession(TOKEN, makeChildProfile());
    await setChildDayStatus("2026-11-23", ALL_FIVE);
    await setChildDayStatus(DAY, NONE);
    expect(mocked.putChildFardStatus.mock.calls.map((c) => c[2].date)).toEqual(["2026-11-23", DAY]);
  });

  it("keeps a newer tap pending when it lands during the upload", async () => {
    const put = deferred<api.CircleSignal>();
    mocked.putChildFardStatus.mockReturnValueOnce(put.promise);
    await saveChildSession(TOKEN, makeChildProfile());
    const firstTap = setChildDayStatus(DAY, ALL_FIVE);
    await new Promise((resolve) => setImmediate(resolve));
    const secondTap = setChildDayStatus(DAY, NONE);
    await new Promise((resolve) => setImmediate(resolve));
    put.resolve({} as api.CircleSignal);
    await Promise.all([firstTap, secondTap]);
    expect(days()[DAY]).toEqual({ value: NONE, pending: true });
  });

  it("leaves a day alone when it was pruned during the upload", async () => {
    const put = deferred<api.CircleSignal>();
    mocked.putChildFardStatus.mockReturnValueOnce(put.promise);
    await saveChildSession(TOKEN, makeChildProfile());
    const firstTap = setChildDayStatus(DAY, ALL_FIVE);
    await new Promise((resolve) => setImmediate(resolve));
    const later = addDays(DAY, 20);
    jest.setSystemTime(new Date(`${later}T12:00:00`));
    const secondTap = setChildDayStatus(later, ALL_FIVE);
    await new Promise((resolve) => setImmediate(resolve));
    put.resolve({} as api.CircleSignal);
    await Promise.all([firstTap, secondTap]);
    expect(days()).toEqual({ [later]: { value: ALL_FIVE, pending: true } });
  });

  it("unlinks when the device was revoked mid-upload", async () => {
    mocked.putChildFardStatus.mockRejectedValueOnce(new ApiError("gone", 404));
    await saveChildSession(TOKEN, makeChildProfile());
    await setChildDayStatus(DAY, ALL_FIVE);
    expect(childSessionStore.getState()).toMatchObject({ token: null, meta: null });
    expect(await AsyncStorage.getItem(CHILD_SESSION_META_KEY)).toBeNull();
  });

  it("drops a day the server refuses as outside the window, then keeps going", async () => {
    await saveChildSession(TOKEN, makeChildProfile());
    mocked.putChildFardStatus.mockRejectedValueOnce(new TypeError("offline"));
    await setChildDayStatus("2026-11-20", ALL_FIVE);
    mocked.putChildFardStatus
      .mockRejectedValueOnce(new ApiError("too old", 400))
      .mockResolvedValueOnce({} as api.CircleSignal);
    await setChildDayStatus(DAY, ALL_FIVE);
    expect(days()).toEqual({ [DAY]: { value: ALL_FIVE, pending: false } });
  });
});

describe("hooks", () => {
  it("expose the session and whether this is a child device", async () => {
    const session = await renderHook(() => useChildSession());
    const isChild = await renderHook(() => useIsChildDevice());
    expect(session.result.current.token).toBeNull();
    expect(isChild.result.current).toBe(false);

    await act(async () => {
      await saveChildSession(TOKEN, makeChildProfile());
    });
    expect(session.result.current).toMatchObject({ status: "ready", token: TOKEN });
    expect(session.result.current.meta?.child.nickname).toBe("Ali");
    expect(isChild.result.current).toBe(true);
  });
});
