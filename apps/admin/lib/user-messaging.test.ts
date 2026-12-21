import { ADMIN_BROADCAST_INTERNAL_SCREENS } from "@munib-tracker/shared/admin-broadcasts";
import { describe, expect, it } from "vitest";
import {
  parseUserMessage,
  USER_MESSAGE_BODY_MAX,
  USER_MESSAGE_LINKS,
  USER_MESSAGE_TITLE_MAX,
  userMessageDedupeKey,
  userMessageRouteData,
} from "./user-messaging";

const valid = { title: "About your report", body: "Thanks — fixed in the next update." };

describe("parseUserMessage", () => {
  it("accepts a title, body, allowlisted link and push flag", () => {
    expect(parseUserMessage({ ...valid, href: "/settings/my-reports", push: "on" })).toEqual({
      ok: true,
      value: { ...valid, href: "/settings/my-reports", push: true },
    });
  });

  it("trims, normalises line endings and defaults to no link / no push", () => {
    expect(parseUserMessage({ title: "  Hi ", body: "a\r\nb ", href: "" })).toEqual({
      ok: true,
      value: { title: "Hi", body: "a\nb", href: null, push: false },
    });
  });

  it.each([
    ["missing title", { ...valid, title: "  " }],
    ["missing body", { ...valid, body: "" }],
    ["title too long", { ...valid, title: "x".repeat(USER_MESSAGE_TITLE_MAX + 1) }],
    ["body too long", { ...valid, body: "x".repeat(USER_MESSAGE_BODY_MAX + 1) }],
    ["link off the allowlist", { ...valid, href: "https://evil.example" }],
    ["relative non-screen link", { ...valid, href: "/admin" }],
    ["non-string fields", { title: 1, body: {} }],
  ])("rejects %s", (_label, input) => {
    expect(parseUserMessage(input)).toEqual({ ok: false });
  });

  it("accepts limits exactly", () => {
    const result = parseUserMessage({
      title: "t".repeat(USER_MESSAGE_TITLE_MAX),
      body: "b".repeat(USER_MESSAGE_BODY_MAX),
    });
    expect(result.ok).toBe(true);
  });
});

describe("message helpers", () => {
  it("offers exactly the broadcast screens plus no link", () => {
    expect(USER_MESSAGE_LINKS.map((l) => l.value)).toEqual([
      "",
      ...ADMIN_BROADCAST_INTERNAL_SCREENS,
    ]);
  });

  it("builds routeData and a per-message dedupe key", () => {
    expect(userMessageRouteData({ href: "/quran" })).toEqual({
      href: "/quran",
      source: "admin_message",
    });
    expect(userMessageRouteData({ href: null })).toEqual({ source: "admin_message" });
    expect(userMessageDedupeKey("abc")).toBe("admin:message:abc");
  });
});
