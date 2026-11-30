import { act, renderHook } from "@testing-library/react-native";
import { useHifzConfirm } from "@/components/quran/surah-reader/use-hifz-confirm";
import type { HifzStatus } from "@/stores/hifz-store";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const mockCycle = jest.fn<Promise<HifzStatus | null>, [number, number]>();
jest.mock("@/stores/hifz-store", () => ({
  ...jest.requireActual("@/stores/hifz-store"),
  useHifzActions: () => ({ cycle: mockCycle }),
}));

type Props = { surahName: string | undefined; hifzMap: Record<string, HifzStatus> };

async function setup(overrides: Partial<Props> = {}) {
  const initialProps: Props = { surahName: "Al-Baqarah", hifzMap: {}, ...overrides };
  return await renderHook((props: Props) => useHifzConfirm(props), { initialProps });
}

describe("useHifzConfirm", () => {
  beforeEach(() => {
    resetToastMock();
    mockCycle.mockReset();
  });

  it("starts with the dialog closed", async () => {
    const { result } = await setup();
    expect(result.current.hifzPending).toBeNull();
    expect(result.current.dialog.visible).toBe(false);
    expect(result.current.dialog.message).toBeUndefined();
    expect(result.current.dialog.destructive).toBe(true);
  });

  it("opens a non-destructive confirmation for an ayah with no status", async () => {
    const { result } = await setup();
    await act(async () => result.current.requestHifz(2, 255));
    expect(result.current.hifzPending).toEqual({ surah: 2, ayah: 255 });
    expect(result.current.dialog.visible).toBe(true);
    expect(result.current.dialog.destructive).toBe(false);
    expect(result.current.dialog.message).toEqual(expect.stringContaining("Al-Baqarah"));
    expect(result.current.dialog.message).toEqual(expect.stringContaining("255"));
  });

  it("asks to clear a memorized ayah (destructive) and falls back to the surah number", async () => {
    const { result } = await setup({ surahName: undefined, hifzMap: { "2:7": "memorized" } });
    await act(async () => result.current.requestHifz(2, 7));
    expect(result.current.dialog.destructive).toBe(true);
    expect(result.current.dialog.message).toEqual(expect.stringContaining("2"));
  });

  it("cancels without cycling", async () => {
    const { result } = await setup();
    await act(async () => result.current.requestHifz(2, 1));
    await act(async () => result.current.cancelHifz());
    expect(result.current.dialog.visible).toBe(false);
    expect(mockCycle).not.toHaveBeenCalled();
  });

  it("does nothing on confirm without a pending ayah", async () => {
    const { result } = await setup();
    await act(async () => result.current.confirmHifz());
    expect(mockCycle).not.toHaveBeenCalled();
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(mockToast.info).not.toHaveBeenCalled();
  });

  it("toasts success when the ayah becomes memorized", async () => {
    mockCycle.mockResolvedValue("memorized");
    const { result } = await setup();
    await act(async () => result.current.requestHifz(2, 3));
    await act(async () => result.current.confirmHifz());
    expect(mockCycle).toHaveBeenCalledWith(2, 3);
    expect(mockToast.success).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining("Al-Baqarah"),
    );
    expect(result.current.hifzPending).toBeNull();
  });

  it("toasts info when the ayah moves to review", async () => {
    mockCycle.mockResolvedValue("review");
    const { result } = await setup({ surahName: undefined });
    await act(async () => result.current.requestHifz(9, 4));
    await act(async () => result.current.confirmHifz());
    expect(mockToast.info).toHaveBeenCalledTimes(1);
    expect(mockToast.success).not.toHaveBeenCalled();
    const [title, body] = mockToast.info.mock.calls[0] as [string, string];
    expect(body).toEqual(expect.stringContaining("9"));
    expect(title).not.toBe("");
  });

  it("toasts the cleared copy when the status is removed", async () => {
    mockCycle.mockResolvedValue(null);
    const { result } = await setup();
    await act(async () => result.current.requestHifz(2, 5));
    await act(async () => result.current.confirmHifz());
    expect(mockToast.info).toHaveBeenCalledTimes(1);
    const reviewTitle = mockToast.info.mock.calls[0]?.[0];

    mockCycle.mockResolvedValue("review");
    await act(async () => result.current.requestHifz(2, 5));
    await act(async () => result.current.confirmHifz());
    expect(mockToast.info.mock.calls[1]?.[0]).not.toBe(reviewTitle);
  });
});
