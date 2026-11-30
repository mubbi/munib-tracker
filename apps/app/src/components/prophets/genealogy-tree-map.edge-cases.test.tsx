import type { ProphetsGenealogyNode } from "@munib-tracker/shared/types";
import { act, screen } from "@testing-library/react-native";
import { useReducedMotion, withTiming } from "react-native-reanimated";

import { GenealogyTreeMap } from "@/components/prophets/genealogy-tree-map";
import i18n from "@/i18n";
import { getProphetsGenealogyNodes } from "@/lib/prophets-genealogy";
import { layoutProphetsGenealogy } from "@/lib/prophets-genealogy-layout";
import { lastCallArgs } from "@/test-support/mock-calls";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("react-native-reanimated", () => ({
  ...require("@/test-support/mocks/reanimated").reanimatedWorkletMock,
  useReducedMotion: jest.fn(() => false),
  withTiming: jest.fn((value: unknown) => value),
}));

// Forwards `touchAction` so the web touch-engagement state is observable.
jest.mock("react-native-gesture-handler", () => {
  const { View: MockView } = require("react-native");
  return {
    ...require("@/test-support/mocks/gesture-handler").gestureHandlerMock,
    GestureDetector: ({ children, touchAction }: { children: unknown; touchAction?: string }) => (
      <MockView testID="gesture-detector" {...{ touchAction }}>
        {children}
      </MockView>
    ),
  };
});

jest.mock("@/lib/prophets-genealogy-layout", () => {
  const actual = jest.requireActual("@/lib/prophets-genealogy-layout");
  return { ...actual, layoutProphetsGenealogy: jest.fn(actual.layoutProphetsGenealogy) };
});

const MAP_LABEL = "Interactive prophets family tree map";
const nodes = getProphetsGenealogyNodes();
const mockedWithTiming = jest.mocked(withTiming);
const mockedReducedMotion = jest.mocked(useReducedMotion);
const mockedLayout = jest.mocked(layoutProphetsGenealogy);

type Props = Parameters<typeof GenealogyTreeMap>[0];

async function renderMap(props: Partial<Props> = {}) {
  const onSelect = jest.fn();
  const view = await renderWithTheme(
    <GenealogyTreeMap
      nodes={nodes}
      selectedId={null}
      onSelect={onSelect}
      height={480}
      {...props}
    />,
  );
  return { onSelect, view };
}

beforeEach(() => {
  mockedWithTiming.mockClear();
  mockedReducedMotion.mockReturnValue(false);
});

describe("GenealogyTreeMap certainty + motion", () => {
  it("labels authentic-hadith nodes with their certainty", async () => {
    const custom: ProphetsGenealogyNode[] = nodes.map((n) =>
      n.id === "ismail" ? { ...n, certainty: "authentic-hadith" } : n,
    );
    await renderMap({ nodes: custom });
    expect(
      screen.getByLabelText(`Ismail, ${i18n.t("prophets.tree.certainty.authentic-hadith")}`),
    ).toBeTruthy();
  });

  it("snaps the fit animation when reduced motion is on", async () => {
    mockedReducedMotion.mockReturnValue(true);
    await renderMap();
    expect(lastCallArgs(mockedWithTiming)[1]).toEqual({ duration: 0 });
  });

  it("animates the fit when reduced motion is off", async () => {
    await renderMap();
    expect(lastCallArgs(mockedWithTiming)[1]).toEqual({ duration: 280 });
  });
});

describe("GenealogyTreeMap with a layout that references unknown nodes", () => {
  afterEach(() => {
    const actual = jest.requireActual("@/lib/prophets-genealogy-layout");
    mockedLayout.mockImplementation(actual.layoutProphetsGenealogy);
  });

  it("skips dangling edges and positions", async () => {
    const actual = jest.requireActual("@/lib/prophets-genealogy-layout");
    mockedLayout.mockImplementation((...args: Parameters<typeof layoutProphetsGenealogy>) => {
      const real = actual.layoutProphetsGenealogy(...args);
      const ghost = { ...real.positions[0], id: "ghost" };
      return {
        ...real,
        positions: [...real.positions, ghost],
        edges: [
          ...real.edges,
          { id: "e-missing-from", kind: "parent", fromId: "nobody", toId: "adam" },
          { id: "e-missing-to", kind: "parent", fromId: "adam", toId: "nobody" },
        ],
      };
    });
    await renderMap();
    // Every real node still renders; the ghost position has no node, so no button for it.
    expect(screen.getByLabelText(/^Adam, /)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /, / })).toHaveLength(nodes.length);
  });
});

type Listener = (event: Record<string, unknown>) => void;
type ViewLike = { props?: { accessibilityLabel?: string } };

const DOM_METHODS = [
  "addEventListener",
  "removeEventListener",
  "contains",
  "getBoundingClientRect",
] as const;

/**
 * Gives the map viewport's `View` instance (Jest's class-based View mock) the DOM
 * surface the web effect needs; other views' calls are ignored.
 */
function installDomViewport() {
  const viewProto = (require("react-native").View as { prototype: Record<string, unknown> })
    .prototype;
  const listeners: Record<string, Listener> = {};
  const docListeners: Record<string, Listener> = {};
  const removed: string[] = [];
  const isViewport = (self: ViewLike) => self.props?.accessibilityLabel === MAP_LABEL;
  Object.assign(viewProto, {
    addEventListener(this: ViewLike, type: string, fn: Listener) {
      if (isViewport(this)) listeners[type] = fn;
    },
    removeEventListener(this: ViewLike, type: string) {
      if (isViewport(this)) removed.push(type);
    },
    contains: (target: unknown) => target === "inside",
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
  });
  const doc = {
    // The theme provider writes CSS variables onto the root element on web.
    documentElement: { style: { setProperty: jest.fn(), removeProperty: jest.fn() } },
    addEventListener: (type: string, fn: Listener) => {
      docListeners[type] = fn;
    },
    removeEventListener: (type: string) => removed.push(`document:${type}`),
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  const uninstall = () => {
    for (const key of DOM_METHODS) delete viewProto[key];
  };
  return { listeners, docListeners, removed, uninstall };
}

function fire(map: Record<string, Listener>, type: string, event: Record<string, unknown> = {}) {
  const fn = map[type];
  if (!fn) throw new Error(`no ${type} listener`);
  return act(async () => fn(event));
}

function wheelEvent(overrides: Record<string, unknown> = {}) {
  return {
    ctrlKey: false,
    metaKey: false,
    deltaMode: 0,
    deltaY: 50,
    clientX: 110,
    clientY: 120,
    preventDefault: jest.fn(),
    ...overrides,
  };
}

describe("GenealogyTreeMap web wheel + touch engagement", () => {
  const onPlatform = usePlatformSwitch();
  const hadDocument = "document" in globalThis;

  let uninstall: () => void = () => {};
  let mounted: { unmount: () => Promise<void> } | null = null;

  // Unmount while the DOM stubs are still installed so the effect cleanup can run.
  afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    uninstall();
    if (!hadDocument) delete (globalThis as { document?: unknown }).document;
  });

  async function mountWebMap() {
    onPlatform({ OS: "web" });
    const dom = installDomViewport();
    uninstall = dom.uninstall;
    const { view } = await renderMap();
    mounted = view;
    // The last fit / recentre animation leaves the scale the wheel zooms from.
    const timingCalls = mockedWithTiming.mock.calls;
    const startScale = Number(timingCalls[timingCalls.length - 3]?.[0]);
    mockedWithTiming.mockClear();
    return { ...dom, view, startScale };
  }

  it("does nothing when the viewport has no DOM listener API", async () => {
    onPlatform({ OS: "web" });
    await renderMap();
    expect(screen.getByTestId("gesture-detector").props.touchAction).toBe("pan-y");
  });

  it("leaves a plain wheel to the page until the map is engaged", async () => {
    const { listeners } = await mountWebMap();
    const event = wheelEvent();
    await fire(listeners, "wheel", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(mockedWithTiming).not.toHaveBeenCalled();
  });

  it("zooms with ctrl + wheel about the cursor", async () => {
    const { listeners, startScale } = await mountWebMap();
    const event = wheelEvent({ ctrlKey: true, deltaY: -40 });
    await fire(listeners, "wheel", event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(lastCallArgs(mockedWithTiming)[1]).toEqual({ duration: 60 });
    expect(mockedWithTiming.mock.calls[0]?.[0]).toBeCloseTo(
      Math.min(startScale * Math.exp(40 * 0.01), 2.6),
      6,
    );
  });

  it.each([
    [0, 10, 10],
    [1, 2, 32],
    [2, 1, 120],
    [1, 30, 120],
  ])(
    "deltaMode %i with deltaY %i zooms out by an effective %i px (clamped at 120)",
    async (deltaMode, deltaY, effective) => {
      const { listeners, startScale } = await mountWebMap();
      await fire(listeners, "pointerdown", { pointerType: "mouse" });
      const event = wheelEvent({ deltaMode, deltaY });
      await fire(listeners, "wheel", event);
      expect(event.preventDefault).toHaveBeenCalled();
      const expected = Math.max(startScale * Math.exp(-effective * 0.0025), 0.38);
      expect(mockedWithTiming.mock.calls[0]?.[0]).toBeCloseTo(expected, 6);
    },
  );

  it("stops capturing the wheel once the pointer leaves", async () => {
    const { listeners } = await mountWebMap();
    await fire(listeners, "pointerdown", { pointerType: "mouse" });
    await fire(listeners, "pointerleave");
    const event = wheelEvent();
    await fire(listeners, "wheel", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("engages touch on a short tap and releases on an outside tap", async () => {
    const { listeners, docListeners } = await mountWebMap();
    const detector = () => screen.getByTestId("gesture-detector").props.touchAction;
    expect(detector()).toBe("pan-y");

    // Mouse pointer-up never engages touch.
    await fire(listeners, "pointerup", { pointerType: "mouse", clientX: 0, clientY: 0 });
    // Touch pointer-up without a matching touch-down is ignored.
    await fire(listeners, "pointerup", { pointerType: "touch", clientX: 0, clientY: 0 });
    expect(detector()).toBe("pan-y");

    await fire(listeners, "pointerdown", { pointerType: "touch", clientX: 5, clientY: 5 });
    await fire(listeners, "pointerup", { pointerType: "touch", clientX: 7, clientY: 6 });
    expect(detector()).toBeUndefined();

    // A touch inside the map, or a mouse press anywhere, keeps it engaged.
    await fire(docListeners, "pointerdown", { pointerType: "touch", target: "inside" });
    await fire(docListeners, "pointerdown", { pointerType: "mouse", target: "outside" });
    expect(detector()).toBeUndefined();

    await fire(docListeners, "pointerdown", { pointerType: "touch", target: "outside" });
    expect(detector()).toBe("pan-y");
  });

  it("treats a long touch drag as a page scroll", async () => {
    const { listeners } = await mountWebMap();
    await fire(listeners, "pointerdown", { pointerType: "touch", clientX: 0, clientY: 0 });
    await fire(listeners, "pointerup", { pointerType: "touch", clientX: 0, clientY: 60 });
    expect(screen.getByTestId("gesture-detector").props.touchAction).toBe("pan-y");
  });

  it("treats a slow touch as a page scroll", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      const { listeners } = await mountWebMap();
      await fire(listeners, "pointerdown", { pointerType: "touch", clientX: 0, clientY: 0 });
      now.mockReturnValue(2_000);
      await fire(listeners, "pointerup", { pointerType: "touch", clientX: 1, clientY: 1 });
      expect(screen.getByTestId("gesture-detector").props.touchAction).toBe("pan-y");
    } finally {
      now.mockRestore();
    }
  });

  it("removes every listener on unmount", async () => {
    const { removed, view } = await mountWebMap();
    mounted = null;
    await view.unmount();
    expect(removed.sort()).toEqual(
      ["document:pointerdown", "pointerdown", "pointerleave", "pointerup", "wheel"].sort(),
    );
  });
});
