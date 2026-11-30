import { readFileSync } from "node:fs";
import path from "node:path";

/** RFC 9116 disclosure file shipped with the Expo web export (`public/.well-known`). */
const text = readFileSync(path.join(__dirname, "../../public/.well-known/security.txt"), "utf8");
const vercel = require("../../vercel.json") as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const field = (name: string) =>
  text
    .split("\n")
    .filter((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))
    .map((l) => l.slice(name.length + 1).trim());

describe("/.well-known/security.txt (RFC 9116)", () => {
  it("has Contact, a future Expires, languages, canonical and policy", () => {
    expect(field("Contact").length).toBeGreaterThan(0);
    expect(Date.parse(field("Expires")[0] ?? "")).toBeGreaterThan(Date.now());
    expect(field("Preferred-Languages")).toEqual(["en"]);
    expect(field("Canonical")).toEqual(["https://my.munibtracker.app/.well-known/security.txt"]);
    expect(field("Policy")[0]).toMatch(/SECURITY\.md$/);
  });

  it("is served as text/plain", () => {
    const rule = vercel.headers.find((h) => h.source === "/.well-known/security.txt");
    expect(rule?.headers).toContainEqual({
      key: "Content-Type",
      value: "text/plain; charset=utf-8",
    });
  });
});
