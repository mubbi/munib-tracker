import { describe, expect, it, vi } from "vitest";

const counts = vi.hoisted(() => ({ values: [] as (number | Error)[] }));

vi.mock("../db", () => {
  // Each `select().from().where()` resolves to the next queued count (or rejects).
  const where = () => {
    const next = counts.values.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve([{ count: next ?? 0 }]);
  };
  return { getDb: () => ({ select: () => ({ from: () => ({ where }) }) }) };
});

const delivery = vi.hoisted(() => ({ value: 0 as number | Error }));

vi.mock("./delivery", () => ({
  getDeliveryAttention: () =>
    delivery.value instanceof Error
      ? Promise.reject(delivery.value)
      : Promise.resolve(delivery.value),
}));

const feedback = vi.hoisted(() => ({ value: 0 as number | Error }));

vi.mock("./feedback", () => ({
  countFeedbackNeedingAttention: () =>
    feedback.value instanceof Error
      ? Promise.reject(feedback.value)
      : Promise.resolve(feedback.value),
}));

const remote = vi.hoisted(() => ({ switchesOff: [] as string[], severity: null as string | null }));

vi.mock("./remote-config", () => ({
  getRemoteConfigState: () =>
    Promise.resolve({
      config: {
        switches: {},
        banner: remote.severity ? { id: "b", message: "m", severity: remote.severity } : null,
      },
      switchesOff: remote.switchesOff,
      lastChange: null,
    }),
}));

const { attentionSourcesFor, getAttentionItems } = await import("./attention");

describe("attentionSourcesFor", () => {
  it.each([
    ["super_admin", ["/reports", "/contact-messages", "/feedback", "/delivery", "/remote-config"]],
    ["support", ["/reports", "/contact-messages", "/feedback"]],
    ["content", ["/reports"]],
    ["ops", ["/delivery", "/remote-config"]],
    ["analytics", ["/feedback"]],
  ] as const)("only counts modules %s can open", (role, modules) => {
    expect(attentionSourcesFor(role).map((s) => s.module)).toEqual(modules);
  });

  it("links to a pre-filtered view of the open work", () => {
    expect(attentionSourcesFor("super_admin").map((s) => s.href)).toEqual([
      "/reports?status=open",
      "/contact-messages?status=new",
      "/feedback?status=new&rating=low&period=30d",
      "/delivery",
      "/remote-config",
    ]);
  });
});

describe("getAttentionItems", () => {
  it("returns a count per visible queue", async () => {
    counts.values = [4, 2];
    feedback.value = 5;
    const items = await getAttentionItems("support");
    expect(items.map(({ module, count }) => ({ module, count }))).toEqual([
      { module: "/reports", count: 4 },
      { module: "/contact-messages", count: 2 },
      { module: "/feedback", count: 5 },
    ]);
    expect(items[0]).not.toHaveProperty("load");
  });

  it("drops a queue whose count fails instead of failing the page", async () => {
    counts.values = [new Error("db down"), 3];
    feedback.value = new Error("db down");
    delivery.value = new Error("db down");
    const items = await getAttentionItems("super_admin");
    expect(items).toEqual([
      expect.objectContaining({ module: "/contact-messages", count: 3 }),
      expect.objectContaining({ module: "/remote-config", count: 0 }),
    ]);
  });

  it("counts overdue or stuck push jobs for ops", async () => {
    delivery.value = 7;
    remote.switchesOff = [];
    remote.severity = null;
    expect(await getAttentionItems("ops")).toEqual([
      { module: "/delivery", href: "/delivery", label: "Overdue or stuck push jobs", count: 7 },
      expect.objectContaining({ module: "/remote-config", count: 0 }),
    ]);
  });

  it("flags switches that are off plus a live critical banner", async () => {
    delivery.value = 0;
    remote.switchesOff = ["masjid_finder", "oauth_apple"];
    remote.severity = "critical";
    const items = await getAttentionItems("ops");
    expect(items.find((i) => i.module === "/remote-config")?.count).toBe(3);
  });
});
