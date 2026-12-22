import { fireEvent, screen } from "@testing-library/react-native";

import {
  canChooseListenerEngine,
  ListenerEngineChoice,
  shouldOfferListenerChoice,
} from "@/components/quran/listener-engine-choice";
import { engineDownloadMb } from "@/constants/recitation-models";
import type { ListenerState } from "@/lib/quran-companion/model/download-job";
import type { RecitationModelManifest } from "@/lib/quran-companion/model/types";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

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

const manifest: RecitationModelManifest = {
  engine: "tilawa-zipformer",
  version: "v",
  files: [],
  downloadedAt: "2026-12-22T00:00:00.000Z",
};

const alternateLabel = `Alternate, about ${engineDownloadMb("tilawa-fastconformer")} MB`;

describe("ListenerEngineChoice", () => {
  it("lists both listeners with their size and reports the pick", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <ListenerEngineChoice
        title="On-device listener"
        value="tilawa-zipformer"
        onChange={onChange}
      />,
    );
    expect(screen.getByText("On-device listener")).toBeTruthy();
    expect(
      screen.getByText(`Recommended, about ${engineDownloadMb("tilawa-zipformer")} MB`),
    ).toBeTruthy();
    expect(screen.getByText(/Use the alternate only if/)).toBeTruthy();
    await fireEvent.press(screen.getByText(alternateLabel));
    expect(onChange).toHaveBeenCalledWith("tilawa-fastconformer");
  });

  it("renders without a heading (Settings has its own section)", async () => {
    await renderWithTheme(<ListenerEngineChoice value="tilawa-zipformer" onChange={jest.fn()} />);
    expect(screen.queryByText("On-device listener")).toBeNull();
    expect(screen.getByText(alternateLabel)).toBeTruthy();
  });
});

describe("listener choice rules (native)", () => {
  usePlatform({ OS: "ios" });

  it.each([
    ["nothing downloaded", listener(), true],
    ["a failed download", listener({ status: "failed", error: "model-unavailable" }), true],
    ["a download running", listener({ status: "downloading" }), false],
    ["the file check", listener({ status: "verifying" }), false],
    ["an installed listener", listener({ status: "ready", manifest }), false],
    ["an unsupported device", listener({ status: "unsupported" }), false],
  ])("offers the choice on practice with %s: %s", (_label, state, expected) => {
    expect(shouldOfferListenerChoice(state)).toBe(expected);
  });

  it("lets Settings switch even with a listener installed", () => {
    expect(canChooseListenerEngine(listener({ status: "ready", manifest }))).toBe(true);
    expect(canChooseListenerEngine(listener({ status: "unsupported" }))).toBe(false);
  });
});

describe("listener choice rules (web)", () => {
  usePlatform({ OS: "web" });

  it("never offers the alternate: the web serves only the recommended listener", () => {
    expect(canChooseListenerEngine(listener())).toBe(false);
    expect(shouldOfferListenerChoice(listener())).toBe(false);
  });
});
