import type { ProphetsTopic, SalahGuideTopic } from "@munib-tracker/shared/types";

import {
  isKidsAllowedPath,
  kidsProphetView,
  kidsRedirectFor,
  kidsSalahTopicView,
} from "./kids-content";

describe("kidsSalahTopicView", () => {
  it("defaults missing steps and madhhab notes to empty lists", () => {
    const topic = { id: "wudu", title: "Wudu", summary: "Short" } as unknown as SalahGuideTopic;
    expect(kidsSalahTopicView(topic)).toEqual({
      id: "wudu",
      title: "Wudu",
      summary: "Short",
      steps: [],
      differenceIds: [],
    });
  });
});

describe("kidsProphetView", () => {
  it("defaults a missing profile to null", () => {
    const topic = {
      id: "nuh",
      title: "Nuh",
      summary: "Summary",
      body: ["Para"],
    } as unknown as ProphetsTopic;
    expect(kidsProphetView(topic)).toEqual({
      id: "nuh",
      title: "Nuh",
      summary: "Summary",
      body: ["Para"],
      profile: null,
    });
  });
});

describe("kidsRedirectFor", () => {
  it("sends the bare root (and trailing slashes) home to /kids", () => {
    expect(kidsRedirectFor("/")).toBe("/kids");
    expect(kidsRedirectFor("//")).toBe("/kids");
  });
});

describe("isKidsAllowedPath sign-in entry points", () => {
  it.each(["/oauth/callback", "/oauth2redirect", "/oauth?code=1"])("%s stays reachable", (path) => {
    expect(isKidsAllowedPath(path)).toBe(true);
  });

  it("bounces the bare root", () => {
    expect(isKidsAllowedPath("/")).toBe(false);
  });
});
