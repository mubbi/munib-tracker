import i18n from "@/i18n";
import { searchGuideGroups } from "@/lib/search-guides";

/**
 * Optional content fields: each mocked corpus keeps its real entries and adds
 * one entry without the optional field, which must still be indexed.
 */
jest.mock("@munib-tracker/shared/content/battles", () => {
  const actual = jest.requireActual("@munib-tracker/shared/content/battles");
  return {
    ...actual,
    BATTLES_TOPICS: [
      ...actual.BATTLES_TOPICS,
      {
        id: "test-battle",
        title: "Zarqonvel encounter",
        summary: "A test battle",
        body: [],
        battleDetails: { location: "Qelmaris plain", outcome: "Truce" },
      },
    ],
  };
});
jest.mock("@munib-tracker/shared/content/prophets", () => {
  const actual = jest.requireActual("@munib-tracker/shared/content/prophets");
  return {
    ...actual,
    PROPHETS_TOPICS: [
      ...actual.PROPHETS_TOPICS,
      {
        id: "test-prophet",
        title: "Test prophet",
        summary: "A test profile",
        body: [],
        profile: { nation: "Vorthelian people", mission: "Calling to tawhid" },
      },
    ],
  };
});
jest.mock("@munib-tracker/shared/content/seerah", () => {
  const actual = jest.requireActual("@munib-tracker/shared/content/seerah");
  return {
    ...actual,
    SEERAH_EVENTS: [
      ...actual.SEERAH_EVENTS,
      { id: "test-seerah", title: "Plindoravex event", body: "No location recorded." },
    ],
  };
});
jest.mock("@munib-tracker/shared/content/sahaba", () => {
  const actual = jest.requireActual("@munib-tracker/shared/content/sahaba");
  return {
    ...actual,
    SAHABA_PROFILES: [
      ...actual.SAHABA_PROFILES,
      {
        id: "test-sahabi",
        name: "Quvarnithel",
        summary: "A test companion",
        body: "No epithet or lifespan.",
        arabicName: "اختبار",
        categories: [],
      },
    ],
  };
});
jest.mock("@munib-tracker/shared/content/excused-guide", () => {
  const actual = jest.requireActual("@munib-tracker/shared/content/excused-guide");
  const { EXCUSED_GUIDES } = actual;
  return {
    ...actual,
    EXCUSED_GUIDES: {
      ...EXCUSED_GUIDES,
      hayd: { ...EXCUSED_GUIDES.hayd, extraSections: undefined },
      sick: { ...EXCUSED_GUIDES.sick, extraSections: undefined },
    },
  };
});

const learnKeys = (query: string) =>
  searchGuideGroups(query, 500).learn.results.map((result) => result.key);

afterEach(() => jest.restoreAllMocks());

describe("searchGuideGroups", () => {
  it.each(["", "   "])("returns nothing for the empty query %p", (query) => {
    expect(searchGuideGroups(query, 10)).toEqual({ learn: { results: [], total: 0 } });
  });

  it("finds a battle whose details list no key events", () => {
    expect(learnKeys("Qelmaris")).toContain("learn:/battles/[topic]:test-battle");
  });

  it("finds a prophet whose profile lists no lessons", () => {
    expect(learnKeys("Vorthelian")).toContain("learn:/prophets/[topic]:test-prophet");
  });

  it("finds a seerah event without a location (and shows no subtitle)", () => {
    const hit = searchGuideGroups("Plindoravex", 50).learn.results.find(
      (r) => r.key === "learn:/seerah:test-seerah",
    );
    expect(hit).toMatchObject({ title: "Plindoravex event", subtitle: undefined, badge: "Seerah" });
  });

  it("finds a companion without an epithet or lifespan, with the Arabic name", () => {
    const hit = searchGuideGroups("Quvarnithel", 50).learn.results.find(
      (r) => r.key === "learn:/sahaba/[id]:test-sahabi",
    );
    expect(hit).toMatchObject({ arabic: "اختبار", params: { id: "test-sahabi" } });
  });

  it("indexes only the hub of an excused guide that has no extra sections", () => {
    const hayd = learnKeys(i18n.t("hayd.title", { lng: "en" })).filter((key) =>
      key.startsWith("learn:/hayd:"),
    );
    expect(hayd).toEqual(["learn:/hayd:hub"]);
    const sick = learnKeys(i18n.t("sick.title", { lng: "en" })).filter((key) =>
      key.startsWith("learn:/sick:"),
    );
    expect(sick).toEqual(["learn:/sick:hub"]);
  });

  it("indexes fiqh differences in English when i18n has no language yet", () => {
    jest.replaceProperty(i18n, "language", undefined as unknown as string);
    expect(learnKeys("witr wajib")).toContain("learn:/fiqh/[id]:witr-status");
  });
});
