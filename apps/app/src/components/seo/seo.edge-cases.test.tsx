import { act, render } from "@testing-library/react-native";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

import type { SeoProps } from "@/components/seo/seo";
import { resetExpoRouterMock, setMockPathname } from "@/test-support/mocks/expo-router";
import { usePlatform } from "@/test-support/platform";

type Tag = ReactElement<Record<string, unknown>>;

let mockHeadChildren: ReactNode = null;
const mockLocalizedUrl = jest.fn();

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("expo-router/head", () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => {
    mockHeadChildren = children;
    return null;
  },
}));
jest.mock("@/config/seo", () => {
  const actual = jest.requireActual("@/config/seo");
  return {
    ...actual,
    SEO_TWITTER: { card: "summary_large_image", site: "@munibsite", creator: "@munibdev" },
    localizedUrl: (path: string, locale: string) =>
      mockLocalizedUrl(path, locale) ?? actual.localizedUrl(path, locale),
  };
});

// The document was loaded at /entry: `initialDocumentPath` is read once at import.
const g = globalThis as Record<string, unknown>;
const win = g.window as Record<string, unknown>;
const previousLocation = win.location;
win.location = { pathname: "/entry" };
const { Seo } = require("@/components/seo/seo") as typeof import("@/components/seo/seo");
win.location = previousLocation;

function headTags(): Tag[] {
  const flat: Tag[] = [];
  Children.forEach(mockHeadChildren, (child) => {
    if (isValidElement(child)) flat.push(child as Tag);
  });
  return flat;
}

const meta = (key: string) =>
  headTags().find((t) => t.props.name === key || t.props.property === key)?.props.content as
    | string
    | undefined;

async function renderSeo(props: SeoProps = {}) {
  mockHeadChildren = null;
  const utils = await render(<Seo {...props} />);
  await act(async () => {
    await Promise.resolve();
  });
  return utils;
}

/** Build-time JSON-LD blocks in a fake document (`textContent: null` = empty script). */
function fakeStaticBlocks(contents: (string | null)[]) {
  const nodes = contents.map((textContent) => ({ textContent, remove: jest.fn() }));
  g.document = { querySelectorAll: jest.fn(() => nodes) };
  return nodes;
}

describe("Seo on web (edge cases)", () => {
  usePlatform({ OS: "web" });
  let previousDocument: unknown;

  beforeEach(() => {
    resetExpoRouterMock();
    mockLocalizedUrl.mockReset();
    previousDocument = g.document;
  });
  afterEach(() => {
    g.document = previousDocument;
  });

  it("emits the twitter:site and twitter:creator handles when configured", async () => {
    setMockPathname("/a");
    await renderSeo({ path: "/a", title: "A page" });
    expect(meta("twitter:site")).toBe("@munibsite");
    expect(meta("twitter:creator")).toBe("@munibdev");
  });

  it("emits no hreflang alternates while every locale shares one URL", async () => {
    setMockPathname("/a");
    mockLocalizedUrl.mockImplementation((path: string) => path);
    await renderSeo({ path: "/a" });
    expect(headTags().filter((t) => t.props.rel === "alternate")).toHaveLength(0);
    expect(headTags().some((t) => t.props.rel === "canonical")).toBe(true);
  });

  it("fails open when the pathname is unavailable, using the home path", async () => {
    setMockPathname(null as unknown as string);
    await renderSeo();
    const canonical = headTags().find((t) => t.props.rel === "canonical");
    const { SEO_ORIGIN } = jest.requireActual("@/config/seo") as typeof import("@/config/seo");
    expect(canonical?.props.href).toBe(SEO_ORIGIN);
    expect(meta("og:type")).toBe("website");
  });

  it("keeps build-time JSON-LD on the entry page when this screen emits an untyped block", async () => {
    const nodes = fakeStaticBlocks([JSON.stringify({ "@type": "Article" })]);
    setMockPathname("/entry");
    await renderSeo({ path: "/entry", jsonLd: { name: "untyped" } });

    expect(headTags().filter((t) => t.type === "script")).toHaveLength(1);
    expect(nodes[0]?.remove).not.toHaveBeenCalled();
  });

  it("drops a re-emitted @type on the entry page, but not untyped or empty blocks", async () => {
    const [article, untyped, empty] = fakeStaticBlocks([
      JSON.stringify({ "@type": "Article" }),
      JSON.stringify({ name: "no type" }),
      null,
    ]);
    setMockPathname("/entry");
    await renderSeo({ path: "/entry", jsonLd: { "@type": "Article" } });

    expect(article?.remove).toHaveBeenCalled();
    expect(untyped?.remove).not.toHaveBeenCalled();
    expect(empty?.remove).not.toHaveBeenCalled();
  });

  it("drops every build-time block after navigating away from the entry page", async () => {
    const nodes = fakeStaticBlocks([JSON.stringify({ "@type": "Article" }), null]);
    setMockPathname("/elsewhere");
    await renderSeo({ path: "/elsewhere" });

    for (const node of nodes) expect(node.remove).toHaveBeenCalled();
  });
});
