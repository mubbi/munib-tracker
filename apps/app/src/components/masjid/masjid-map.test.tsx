import { act, screen } from "@testing-library/react-native";

import { MasjidMap } from "@/components/masjid/masjid-map";
import { renderWithTheme } from "@/test-support/render";

type WebViewProps = {
  source: { html: string; baseUrl: string };
  onMessage: (event: { nativeEvent: { data: string } }) => void;
  onError: () => void;
  onShouldStartLoadWithRequest: (request: { url: string }) => boolean;
};

const mockWebView: { props: WebViewProps | null } = { props: null };

jest.mock("react-native-webview", () => {
  const { View } = require("react-native");
  return {
    WebView: (props: WebViewProps) => {
      mockWebView.props = props;
      return <View testID="map-webview" />;
    },
  };
});

jest.mock("@/lib/open-external-link", () => ({ openExternalLink: jest.fn(async () => true) }));

const { openExternalLink } = jest.requireMock("@/lib/open-external-link") as {
  openExternalLink: jest.Mock;
};

const ME = { lat: 51.5, lon: -0.12 };
const MASJIDS = [{ key: "way/1", lat: 51.51, lon: -0.11, name: "East Masjid" }];

function webView(): WebViewProps {
  if (!mockWebView.props) throw new Error("WebView never rendered");
  return mockWebView.props;
}

async function setup() {
  const onSelect = jest.fn();
  await renderWithTheme(<MasjidMap me={ME} masjids={MASJIDS} onSelect={onSelect} height={240} />);
  return { onSelect };
}

/** The skeleton overlay drawn over the map while it loads. */
const loadingOverlays = () =>
  screen.container.queryAll((node) => node.props.pointerEvents === "none");

const send = (data: string) => act(() => webView().onMessage({ nativeEvent: { data } }));

beforeEach(() => {
  mockWebView.props = null;
  openExternalLink.mockClear();
});

describe("MasjidMap (native WebView)", () => {
  it("loads the inline map document with a loading skeleton", async () => {
    await setup();
    expect(screen.getByLabelText("Map of nearby masjids")).toBeTruthy();
    expect(webView().source.baseUrl).toBe("https://masjid-map.local/");
    expect(webView().source.html).toContain("East Masjid");
    expect(loadingOverlays()).toHaveLength(1);
  });

  it("drops the skeleton once the map reports ready", async () => {
    await setup();
    await send(JSON.stringify({ type: "ready" }));
    expect(loadingOverlays()).toHaveLength(0);
    expect(screen.getByTestId("map-webview")).toBeTruthy();
  });

  it("reports pin taps and ignores foreign messages", async () => {
    const { onSelect } = await setup();
    await send("not json");
    expect(onSelect).not.toHaveBeenCalled();
    await send(JSON.stringify({ type: "select", key: "way/1" }));
    await send(JSON.stringify({ type: "select", key: null }));
    expect(onSelect.mock.calls).toEqual([["way/1"], [null]]);
  });

  it.each([
    ["an error message", () => send(JSON.stringify({ type: "error" }))],
    ["a WebView error", () => act(() => webView().onError())],
  ])("falls back to the unavailable note on %s", async (_label, fail) => {
    await setup();
    await fail();
    expect(screen.getByText("The map couldn't load. The list still works.")).toBeTruthy();
    expect(screen.queryByTestId("map-webview")).toBeNull();
  });

  it("keeps the inline document and opens outside https links in the in-app browser", async () => {
    await setup();
    const guard = webView().onShouldStartLoadWithRequest;
    expect(guard({ url: "about:blank" })).toBe(true);
    expect(guard({ url: "https://masjid-map.local/tiles" })).toBe(true);
    expect(openExternalLink).not.toHaveBeenCalled();
    expect(guard({ url: "https://www.openstreetmap.org/copyright" })).toBe(false);
    expect(openExternalLink).toHaveBeenCalledWith("https://www.openstreetmap.org/copyright");
    expect(guard({ url: "javascript:alert(1)" })).toBe(false);
    expect(openExternalLink).toHaveBeenCalledTimes(1);
  });
});
