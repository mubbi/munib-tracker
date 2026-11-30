import { fireEvent, screen } from "@testing-library/react-native";

import { PracticeListenerGate } from "@/components/quran/practice-listener-gate";
import type { ListenerState } from "@/lib/quran-companion/model/download-job";
import { quranListenerStore } from "@/stores/quran-listener-store";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => true }));

function listener(overrides: Partial<ListenerState> = {}): ListenerState {
  return {
    status: "not-downloaded",
    engine: "tilawa-zipformer",
    manifest: null,
    bytesDone: 0,
    bytesTotal: 0,
    error: null,
    ...overrides,
  };
}

async function renderGate(state: ListenerState) {
  const props = { onOpenReader: jest.fn(), onBack: jest.fn() };
  await renderWithTheme(
    <PracticeListenerGate listener={state} engine="tilawa-zipformer" wifiOnly={false} {...props} />,
  );
  return props;
}

describe("PracticeListenerGate", () => {
  afterEach(() => jest.restoreAllMocks());

  it("says the listener is required and downloads it in place", async () => {
    const download = jest
      .spyOn(quranListenerStore.getState(), "download")
      .mockResolvedValue("started" as never);
    await renderGate(listener());
    expect(screen.getByText("Download the listener to practice")).toBeTruthy();
    await fireEvent.press(screen.getByText("Download"));
    expect(download).toHaveBeenCalledWith("tilawa-zipformer", {
      wifiOnly: false,
      allowCellular: false,
    });
  });

  it("asks before using mobile data", async () => {
    jest
      .spyOn(quranListenerStore.getState(), "download")
      .mockResolvedValue("needs-cellular-confirm" as never);
    await renderGate(listener());
    await fireEvent.press(screen.getByText("Download"));
    expect(await screen.findByText("Use mobile data")).toBeTruthy();
  });

  it("points to the reader when this device can't run the listener", async () => {
    const props = await renderGate(listener({ status: "unsupported" }));
    expect(screen.getByText("Practice isn't available on this device")).toBeTruthy();
    expect(screen.queryByText("Download")).toBeNull();
    await fireEvent.press(screen.getByText("Open in the reader"));
    expect(props.onOpenReader).toHaveBeenCalled();
  });
});
