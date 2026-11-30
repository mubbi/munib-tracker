import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";
import { proxy } from "../proxy";

const text = readFileSync(path.join(process.cwd(), "public/.well-known/security.txt"), "utf8");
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
    expect(field("Canonical")).toEqual(["https://admin.munibtracker.app/.well-known/security.txt"]);
    expect(field("Policy")[0]).toMatch(/SECURITY\.md$/);
  });

  it("is served as text/plain", async () => {
    const rules = await nextConfig.headers?.();
    expect(rules?.find((r) => r.source === "/.well-known/security.txt")?.headers).toContainEqual({
      key: "Content-Type",
      value: "text/plain; charset=utf-8",
    });
  });

  it("is reachable without a session (no login redirect), unlike other paths", () => {
    const ok = proxy(new NextRequest("https://admin.munibtracker.app/.well-known/security.txt"));
    expect(ok.headers.get("location")).toBeNull();
    const other = proxy(new NextRequest("https://admin.munibtracker.app/users"));
    expect(other.headers.get("location")).toContain("/login");
  });
});
