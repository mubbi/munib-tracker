import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const text = readFileSync(path.join(process.cwd(), "public/.well-known/security.txt"), "utf8");
const field = (name: string) =>
  text
    .split("\n")
    .filter((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))
    .map((l) => l.slice(name.length + 1).trim());

describe("/.well-known/security.txt (RFC 9116)", () => {
  it("has Contact, a future Expires, languages, canonical and policy", () => {
    expect(field("Contact").length).toBeGreaterThan(0);
    expect(field("Contact").every((c) => c.startsWith("https://"))).toBe(true);
    expect(Date.parse(field("Expires")[0] ?? "")).toBeGreaterThan(Date.now());
    expect(field("Preferred-Languages")).toEqual(["en"]);
    expect(field("Canonical")).toEqual(["https://munibtracker.app/.well-known/security.txt"]);
    expect(field("Policy")[0]).toMatch(/SECURITY\.md$/);
  });

  it("is served as text/plain", async () => {
    const rules = await nextConfig.headers?.();
    const rule = rules?.find((r) => r.source === "/.well-known/security.txt");
    expect(rule?.headers).toContainEqual({
      key: "Content-Type",
      value: "text/plain; charset=utf-8",
    });
  });

  it("is skipped by the locale proxy matcher (dotted path)", async () => {
    const { config } = await import("../proxy");
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test("/.well-known/security.txt")).toBe(false);
    expect(re.test("/en/features")).toBe(true);
  });

  it("is not listed in the sitemap", async () => {
    const sitemap = (await import("../app/sitemap")).default;
    const entries = await sitemap();
    expect(entries.some((e) => e.url.includes("security.txt"))).toBe(false);
  });
});
