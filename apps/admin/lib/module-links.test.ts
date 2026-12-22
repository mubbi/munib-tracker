import { describe, expect, it } from "vitest";
import { hrefIfAllowed } from "./module-links";

describe("hrefIfAllowed", () => {
  it("returns the href only for modules the role can open", () => {
    expect(hrefIfAllowed("support", "/reports", "/reports?status=open")).toBe(
      "/reports?status=open",
    );
    expect(hrefIfAllowed("analytics", "/reports", "/reports?status=open")).toBeUndefined();
    expect(hrefIfAllowed("ops", "/users")).toBeUndefined();
    expect(hrefIfAllowed("super_admin", "/users")).toBe("/users");
  });

  it("ignores unknown modules", () => {
    expect(hrefIfAllowed("super_admin", "/nope")).toBeUndefined();
  });
});
