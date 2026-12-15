import { addDays, getLocalDateString } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { ALL_FIVE, makeChildProfile } from "@/test-support/circles";
import { resetSafeSecureStoreMock } from "@/test-support/mocks/safe-secure-store";

import * as api from "./api";
import {
  __resetChildSessionStoreForTests,
  childSessionStore,
  clearChildSession,
  flushPendingChildStatuses,
  saveChildSession,
  setChildDayStatus,
} from "./child-session";

jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);

jest.mock("./api", () => {
  const actual = jest.requireActual("./api");
  return { ...actual, getChildMe: jest.fn(), putChildFardStatus: jest.fn() };
});

const mocked = api as jest.Mocked<typeof api>;
const TOKEN = "mtc_abcdefghijklmnopqrstuvwx";

// Taps older than the 14-day local cache are pruned, so the test days follow the clock.
const TODAY = getLocalDateString();
const YESTERDAY = addDays(TODAY, -1);

beforeEach(async () => {
  jest.clearAllMocks();
  resetSafeSecureStoreMock();
  await AsyncStorage.clear();
  await clearChildSession();
  __resetChildSessionStoreForTests();
  mocked.putChildFardStatus.mockResolvedValue({} as never);
});

/**
 * Regression: a flush that finished without awaiting (nothing to upload) used
 * to leave its settled promise cached in `flushing`, so every later flush was
 * a no-op and the child's taps stayed pending until the app restarted. The
 * kids screen and the circles host call flushPendingChildStatuses() on mount,
 * usually with nothing pending, so this hit every child device.
 */
describe("flushPendingChildStatuses after an empty flush", () => {
  it("still uploads taps after a flush with no session", async () => {
    await flushPendingChildStatuses();
    await saveChildSession(TOKEN, makeChildProfile());
    await setChildDayStatus(YESTERDAY, ALL_FIVE);
    expect(mocked.putChildFardStatus).toHaveBeenCalledWith(TOKEN, "c-fam", {
      date: YESTERDAY,
      ...ALL_FIVE,
    });
    expect(childSessionStore.getState().meta?.days[YESTERDAY]?.pending).toBe(false);
  });

  it("still uploads taps after a flush with nothing pending", async () => {
    await saveChildSession(TOKEN, makeChildProfile());
    await flushPendingChildStatuses();
    await flushPendingChildStatuses();
    expect(mocked.putChildFardStatus).not.toHaveBeenCalled();
    await setChildDayStatus(TODAY, ALL_FIVE);
    expect(mocked.putChildFardStatus).toHaveBeenCalledTimes(1);
    expect(childSessionStore.getState().meta?.days[TODAY]?.pending).toBe(false);
  });

  it("shares one in-flight run between concurrent calls, then allows a new run", async () => {
    let release: () => void = () => {};
    mocked.putChildFardStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({} as never);
        }),
    );
    await saveChildSession(TOKEN, makeChildProfile());
    const tap = setChildDayStatus(YESTERDAY, ALL_FIVE);
    // Let the tap's write land and its flush start the (blocked) request.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const first = flushPendingChildStatuses();
    const second = flushPendingChildStatuses();
    expect(second).toBe(first);
    release();
    await tap;
    await first;
    expect(mocked.putChildFardStatus).toHaveBeenCalledTimes(1);
    // The finished run was released, so the next tap uploads again.
    await setChildDayStatus(TODAY, ALL_FIVE);
    expect(mocked.putChildFardStatus).toHaveBeenCalledTimes(2);
  });
});
