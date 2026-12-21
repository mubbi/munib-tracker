import { describe, expect, it } from "vitest";
import {
  administrationHref,
  currentAdministrationHref,
  otherSectionParams,
} from "./administration-filters";

const params = {
  role: "ops",
  enabled: "1",
  sessionPeriod: "7d",
  period: "30d",
  action: "update_admin_role",
  actor: " ",
  page: "3",
  error: "forbidden",
};

describe("administration filter sections", () => {
  it("keeps the other sections' params (never page, error or blanks)", () => {
    expect(otherSectionParams(params, "admins")).toEqual({
      sessionPeriod: "7d",
      period: "30d",
      action: "update_admin_role",
    });
    expect(otherSectionParams(params, "audit")).toEqual({
      role: "ops",
      enabled: "1",
      sessionPeriod: "7d",
    });
  });

  it("clears a section by linking to the other sections only", () => {
    expect(administrationHref(otherSectionParams(params, "sessions"))).toBe(
      "/administration?role=ops&enabled=1&period=30d&action=update_admin_role",
    );
    expect(administrationHref({})).toBe("/administration");
  });

  it("returns form actions to the same filters and audit page", () => {
    expect(currentAdministrationHref(params)).toBe(
      "/administration?role=ops&enabled=1&sessionPeriod=7d&period=30d&action=update_admin_role&page=3",
    );
    expect(currentAdministrationHref({ page: "1" })).toBe("/administration");
  });

  it("reads the first value of a repeated param", () => {
    expect(
      otherSectionParams({ role: ["support", "ops"], actor: [" a@b.c ", "x"] }, "sessions"),
    ).toEqual({ role: "support", actor: "a@b.c" });
    expect(currentAdministrationHref({ page: ["2"], targetType: [] })).toBe(
      "/administration?page=2",
    );
  });
});
