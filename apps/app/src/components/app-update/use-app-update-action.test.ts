import { act, renderHook } from "@testing-library/react-native";

import { useAppUpdateAction } from "@/components/app-update/use-app-update-action";
import i18n from "@/i18n";
import { deferred } from "@/test-support/async";
import { buildAppVersionMeta } from "@/test-support/fixtures/app-version";
import {
  mockAppUpdateActions,
  resetAppUpdateActionsMock,
} from "@/test-support/mocks/app-update-actions";

jest.mock(
  "@/lib/app/app-update-actions",
  () => require("@/test-support/mocks/app-update-actions").appUpdateActionsMock,
);

const META = buildAppVersionMeta();

/** Holds the next store open until the test settles it. */
function pendingOpen() {
  const open = deferred<boolean>();
  mockAppUpdateActions.performAppUpdate.mockReturnValueOnce(open.promise);
  return open;
}

function setup(meta = META, isHard = false) {
  return renderHook(() => useAppUpdateAction(meta, isHard));
}

beforeEach(() => resetAppUpdateActionsMock());

describe("useAppUpdateAction", () => {
  it("starts idle", async () => {
    const { result } = await setup();
    expect(result.current).toMatchObject({ opening: false, failed: false });
  });

  it("opens the store with the hard flag and the app language", async () => {
    const { result } = await setup(META, true);
    await act(async () => result.current.runUpdate());
    expect(mockAppUpdateActions.performAppUpdate).toHaveBeenCalledWith(META, {
      isHard: true,
      locale: i18n.language,
    });
    expect(result.current).toMatchObject({ opening: false, failed: false });
  });

  it("is busy while the store opens and ignores repeat presses", async () => {
    const open = pendingOpen();
    const { result } = await setup();

    await act(async () => {
      result.current.runUpdate();
      result.current.runUpdate();
    });
    expect(result.current.opening).toBe(true);
    expect(mockAppUpdateActions.performAppUpdate).toHaveBeenCalledTimes(1);

    await act(async () => open.resolve(true));
    expect(result.current).toMatchObject({ opening: false, failed: false });

    // Settled: a later press opens again.
    await act(async () => result.current.runUpdate());
    expect(mockAppUpdateActions.performAppUpdate).toHaveBeenCalledTimes(2);
  });

  it("reports a failed open, and clears it on the next attempt", async () => {
    mockAppUpdateActions.performAppUpdate.mockResolvedValueOnce(false);
    const { result } = await setup();

    await act(async () => result.current.runUpdate());
    expect(result.current).toMatchObject({ opening: false, failed: true });

    const open = pendingOpen();
    await act(async () => result.current.runUpdate());
    expect(result.current).toMatchObject({ opening: true, failed: false });
    await act(async () => open.resolve(true));
    expect(result.current.failed).toBe(false);
  });

  it("does nothing without version metadata", async () => {
    const { result } = await setup(null as unknown as typeof META);
    await act(async () => result.current.runUpdate());
    expect(mockAppUpdateActions.performAppUpdate).not.toHaveBeenCalled();
    expect(result.current.opening).toBe(false);
  });

  it("does not update state after unmounting mid-open", async () => {
    const open = pendingOpen();
    const errors = jest.spyOn(console, "error");
    const { result, unmount } = await setup();

    await act(async () => result.current.runUpdate());
    await act(async () => unmount());
    await act(async () => open.resolve(false));

    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
