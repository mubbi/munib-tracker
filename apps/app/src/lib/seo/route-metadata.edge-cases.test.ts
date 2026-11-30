import { SEO_APP, SEO_TWITTER } from "@/config/seo";
import { getRouteSeo } from "@/config/seo-routes";

import { buildRouteMetadata, routeMetadata } from "./route-metadata";

jest.mock("@/config/seo-routes", () => {
  const actual = jest.requireActual("@/config/seo-routes");
  return { ...actual, getRouteSeo: jest.fn(actual.getRouteSeo) };
});

const getRouteSeoMock = getRouteSeo as jest.Mock;
const twitter = SEO_TWITTER as { site?: string; creator?: string };

afterEach(() => {
  getRouteSeoMock.mockImplementation(jest.requireActual("@/config/seo-routes").getRouteSeo);
  twitter.site = undefined;
  twitter.creator = undefined;
});

describe("buildRouteMetadata fallbacks", () => {
  it("uses the formatted title and the app description when an entry has neither", () => {
    getRouteSeoMock.mockReturnValue({});
    const meta = buildRouteMetadata("/bare");
    expect(meta?.description).toBe(SEO_APP.description);
    expect(meta?.title).toBeTruthy();
    expect(meta?.openGraph?.title).toBe(meta?.title);
    expect(meta?.twitter).not.toHaveProperty("site");
    expect(meta?.twitter).not.toHaveProperty("creator");
  });

  it("adds the Twitter site and creator handles when configured", () => {
    twitter.site = "@munib";
    twitter.creator = "@author";
    expect(buildRouteMetadata("/")?.twitter).toMatchObject({
      site: "@munib",
      creator: "@author",
    });
  });
});

describe("routeMetadata", () => {
  it("returns null when the template's params are missing", async () => {
    const generate = routeMetadata("/quran/[surah]");
    await expect(Promise.resolve(generate(undefined as never, {}))).resolves.toBeNull();
  });
});
