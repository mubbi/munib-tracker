import { describe, expect, it } from "vitest";
import { paletteCommandsFor, paletteResults, paletteSearchScopesFor } from "./command-palette";

const ids = (commands: { id: string }[]) => commands.map((c) => c.id);
const USER_ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";

describe("paletteCommandsFor", () => {
  it("only offers modules and actions the role can open", () => {
    const analytics = ids(paletteCommandsFor("analytics"));
    expect(analytics).toContain("nav:/dashboard");
    expect(analytics).toContain("nav:/feedback");
    expect(analytics).not.toContain("nav:/users");
    expect(analytics).not.toContain("action:unverified-guests");
    expect(analytics).not.toContain("action:new-broadcast");

    const support = ids(paletteCommandsFor("support"));
    expect(support).toContain("action:unverified-guests");
    expect(support).toContain("action:open-reports");
    expect(support).toContain("action:low-star-feedback");
    expect(support).not.toContain("action:new-broadcast");

    expect(ids(paletteCommandsFor("content"))).toContain("action:new-broadcast");
  });
});

describe("paletteResults", () => {
  const role = "super_admin";
  const commands = paletteCommandsFor(role);
  const scopes = paletteSearchScopesFor(role);

  it("lists every command for an empty query", () => {
    expect(paletteResults("  ", commands, scopes)).toEqual(commands);
  });

  it("matches labels, paths and keywords word by word", () => {
    expect(ids(paletteResults("contact", commands, scopes))).toEqual(
      expect.arrayContaining(["nav:/contact-messages", "action:new-messages"]),
    );
    expect(ids(paletteResults("crawler", commands, scopes))).toContain("action:unverified-guests");
    expect(ids(paletteResults("unhappy", commands, scopes))).toContain("action:low-star-feedback");
    expect(ids(paletteResults("new broad", commands, scopes))).toContain("action:new-broadcast");
  });

  it("hands free text to the module searches", () => {
    const results = paletteResults("fatima@", commands, scopes);
    expect(results.find((c) => c.id === "search:users")?.href).toBe("/users?q=fatima%40");
    expect(results.find((c) => c.id === "search:reports")?.href).toBe("/reports?q=fatima%40");
    expect(ids(results)).not.toContain("search:user-id");
  });

  it("opens a pasted UUID directly", () => {
    const results = paletteResults(USER_ID.toUpperCase(), commands, scopes);
    expect(results.find((c) => c.id === "search:user-id")?.href).toBe(`/users/${USER_ID}`);
    expect(results.find((c) => c.id === "search:report-id")?.href).toBe(`/reports/${USER_ID}`);
  });

  it("never offers a user search to roles without user data access", () => {
    const results = paletteResults(
      USER_ID,
      paletteCommandsFor("content"),
      paletteSearchScopesFor("content"),
    );
    expect(ids(results)).not.toContain("search:users");
    expect(ids(results)).not.toContain("search:user-id");
    expect(ids(results)).toContain("search:report-id");
    expect(ids(paletteResults("x", [], paletteSearchScopesFor("analytics")))).toEqual([]);
  });
});
