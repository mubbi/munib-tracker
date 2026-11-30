import { act, renderHook } from "@testing-library/react-native";

import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

import { useCircleRun } from "./use-circle-run";

async function setup() {
  const { result } = await renderHook(() => useCircleRun());
  return result.current;
}

beforeEach(() => {
  resetToastMock();
});

describe("useCircleRun", () => {
  it("shows the success toast for the given key", async () => {
    const run = await setup();
    const fn = jest.fn(async () => "ok");
    await act(() => run(fn, "family.child.deleted"));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(mockToast.success).toHaveBeenCalledWith("Child profile deleted");
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("stays quiet on success without a key", async () => {
    const run = await setup();
    await act(() => run(async () => undefined));
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("says the action needs internet when the request never left the device", async () => {
    const run = await setup();
    await act(() =>
      run(async () => {
        throw new TypeError("Network request failed");
      }, "family.child.deleted"),
    );
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(mockToast.error).toHaveBeenCalledWith(
      "This feature needs an internet connection. Connect and try again.",
    );
  });

  it("falls back to the generic action-failed line and never throws", async () => {
    const run = await setup();
    await expect(
      act(() =>
        run(async () => {
          throw new Error("bad request");
        }),
      ),
    ).resolves.toBeUndefined();
    expect(mockToast.error).toHaveBeenCalledWith("That didn't work. Try again.");
  });
});
