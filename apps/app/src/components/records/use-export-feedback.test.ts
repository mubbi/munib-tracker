import { act, renderHook } from "@testing-library/react-native";

import { useExportFeedback } from "@/components/records/use-export-feedback";
import type { ExportDocumentResult } from "@/lib/printable/export-document-types";
import { deferred } from "@/test-support/async";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

beforeEach(() => resetToastMock());

describe("useExportFeedback", () => {
  it("runs the export quietly when it is shared", async () => {
    const { result } = await renderHook(() => useExportFeedback());
    const task = jest.fn(async (): Promise<ExportDocumentResult> => "shared");

    await act(() => result.current.run(task));

    expect(task).toHaveBeenCalledTimes(1);
    expect(mockToast.info).not.toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(false);
  });

  it("tells the user when this device can't share or print", async () => {
    const { result } = await renderHook(() => useExportFeedback());
    await act(() => result.current.run(async () => "unavailable"));
    expect(mockToast.info).toHaveBeenCalledWith(
      "Printing and sharing aren't available on this device.",
    );
  });

  it("shows an error toast instead of failing silently", async () => {
    const { result } = await renderHook(() => useExportFeedback());
    await act(() =>
      result.current.run(async () => {
        throw new Error("render failed");
      }),
    );
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't create the document. Please try again.");
    expect(result.current.busy).toBe(false);
  });

  it("ignores a second tap while an export is running, then accepts a new one", async () => {
    const { result } = await renderHook(() => useExportFeedback());
    const pending = deferred<ExportDocumentResult>();
    const first = jest.fn(() => pending.promise);
    const second = jest.fn(async (): Promise<ExportDocumentResult> => "printed");

    let firstRun: Promise<void> = Promise.resolve();
    await act(async () => {
      firstRun = result.current.run(first);
    });
    expect(result.current.busy).toBe(true);

    await act(() => result.current.run(second));
    expect(second).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve("shared");
      await firstRun;
    });
    expect(result.current.busy).toBe(false);

    await act(() => result.current.run(second));
    expect(second).toHaveBeenCalledTimes(1);
  });
});
