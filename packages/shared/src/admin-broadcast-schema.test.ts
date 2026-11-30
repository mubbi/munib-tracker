import { describe, expect, it } from "vitest";

import { adminBroadcastFiltersSchema, createAdminBroadcastSchema } from "./admin-broadcast-schema";

const valid = {
  requestId: "3f1c2b8e-6a4d-4c1e-9b7a-2d5e8f0a1c3b",
  title: " Ramadan update ",
  body: "Open the app",
  category: "content",
  sendInApp: true,
  sendPush: false,
  scheduleMode: "immediate",
  linkType: "internal",
  internalScreen: "/dua",
  filters: { locales: ["en", "ur"], platforms: ["ios"], activeWithinDays: 7 },
} as const;

const firstMessage = (input: unknown) => {
  const parsed = createAdminBroadcastSchema.safeParse(input);
  return parsed.success ? null : parsed.error.issues[0]?.message;
};

describe("createAdminBroadcastSchema", () => {
  it("accepts a wizard payload and trims text fields", () => {
    const parsed = createAdminBroadcastSchema.parse(valid);
    expect(parsed.title).toBe("Ramadan update");
    expect(parsed.filters?.locales).toEqual(["en", "ur"]);
  });

  it.each([
    ["a missing request id", { requestId: "nope" }, "Missing send request id — reload the page"],
    ["an empty title", { title: "   " }, "Title is required"],
    ["an empty body", { body: "" }, "Body is required"],
  ])("rejects %s with the admin-facing message", (_label, patch, message) => {
    expect(firstMessage({ ...valid, ...patch })).toBe(message);
  });

  it.each([
    ["an over-long title", { title: "x".repeat(51) }],
    ["an unknown category", { category: "spam" }],
    ["an unlisted internal screen", { internalScreen: "/settings/delete-account" }],
    ["a negative confirmed audience", { confirmedAudience: -1 }],
    ["an unknown schedule mode", { scheduleMode: "later" }],
  ])("rejects %s", (_label, patch) => {
    expect(createAdminBroadcastSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});

describe("adminBroadcastFiltersSchema", () => {
  it("rejects locale codes the app does not ship", () => {
    const parsed = adminBroadcastFiltersSchema.safeParse({ locales: ["en", "xx"] });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe("Invalid locale code");
  });

  it.each([
    { activeWithinDays: 0 },
    { inactiveForDays: 366 },
    { activeWithinDays: 1.5 },
    { platforms: ["windows"] },
  ])("rejects %j", (filters) => {
    expect(adminBroadcastFiltersSchema.safeParse(filters).success).toBe(false);
  });
});
