import { act, screen } from "@testing-library/react-native";

import { MasjidMap } from "@/components/masjid/masjid-map.web";
import { queryHostsByType } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";

type MessageListener = (event: { source: unknown; data: unknown }) => void;

const ME = { lat: 51.5, lon: -0.12 };
const MASJIDS = [{ key: "way/1", lat: 51.51, lon: -0.11, name: "East Masjid" }];

/** Captures the window "message" listeners the map registers. */
const listeners = new Set<MessageListener>();
const target = window as unknown as {
  addEventListener: (type: string, fn: MessageListener) => void;
  removeEventListener: (type: string, fn: MessageListener) => void;
};
const original = { add: target.addEventListener, remove: target.removeEventListener };

beforeEach(() => {
  listeners.clear();
  target.addEventListener = (type, fn) => {
    if (type === "message") listeners.add(fn);
  };
  target.removeEventListener = (type, fn) => {
    if (type === "message") listeners.delete(fn);
  };
});

afterEach(() => {
  target.addEventListener = original.add;
  target.removeEventListener = original.remove;
});

const iframe = () => {
  const [node] = queryHostsByType("iframe");
  if (!node) throw new Error("no iframe");
  return node;
};

/**
 * Posts a message as the map iframe would. The test renderer's host instance has
 * no `contentWindow`, so a message from "our" frame carries `source: undefined`.
 */
const post = (data: unknown, source: unknown = undefined) =>
  act(() => {
    for (const listener of listeners) listener({ source, data });
  });

const loadingOverlays = () =>
  screen.container.queryAll((node) => node.props.pointerEvents === "none");

async function setup(onSelect = jest.fn()) {
  const utils = await renderWithTheme(
    <MasjidMap me={ME} masjids={MASJIDS} onSelect={onSelect} height={240} />,
  );
  return { onSelect, ...utils };
}

describe("MasjidMap (web iframe)", () => {
  it("renders the sandboxed map document with a loading skeleton", async () => {
    await setup();
    const frame = iframe();
    expect(frame.props.title).toBe("Map of nearby masjids");
    expect(frame.props.sandbox).toBe("allow-scripts allow-popups allow-popups-to-escape-sandbox");
    expect(frame.props.referrerPolicy).toBe("no-referrer");
    expect(frame.props.srcDoc).toContain("East Masjid");
    expect(loadingOverlays()).toHaveLength(1);
  });

  it("drops the skeleton when its frame reports ready", async () => {
    await setup();
    await post(JSON.stringify({ type: "ready" }));
    expect(loadingOverlays()).toHaveLength(0);
  });

  it("ignores messages from other windows and unparseable ones", async () => {
    const { onSelect } = await setup();
    await post(JSON.stringify({ type: "select", key: "way/1" }), { other: true });
    await post({ type: "select" });
    expect(onSelect).not.toHaveBeenCalled();
    expect(loadingOverlays()).toHaveLength(1);
  });

  it("forwards pin taps to the latest onSelect", async () => {
    const first = jest.fn();
    const { rerender } = await setup(first);
    const latest = jest.fn();
    await rerender(<MasjidMap me={ME} masjids={MASJIDS} onSelect={latest} height={240} />);
    await post(JSON.stringify({ type: "select", key: "way/1" }));
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledWith("way/1");
  });

  it("shows the unavailable note on error and then ignores further messages", async () => {
    const { onSelect } = await setup();
    await post(JSON.stringify({ type: "error" }));
    expect(screen.getByText("The map couldn't load. The list still works.")).toBeTruthy();
    expect(queryHostsByType("iframe")).toHaveLength(0);
    await post(JSON.stringify({ type: "select", key: "way/1" }), undefined);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("restarts the load state and removes its listener on a new document", async () => {
    const { rerender, unmount } = await setup();
    await post(JSON.stringify({ type: "ready" }));
    await rerender(
      <MasjidMap
        me={ME}
        masjids={[...MASJIDS, { key: "node/2", lat: 51.52, lon: -0.1, name: "West Masjid" }]}
        onSelect={jest.fn()}
        height={240}
      />,
    );
    expect(loadingOverlays()).toHaveLength(1);
    expect(listeners.size).toBe(1);
    await unmount();
    expect(listeners.size).toBe(0);
  });
});
