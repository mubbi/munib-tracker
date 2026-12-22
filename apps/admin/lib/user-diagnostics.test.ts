import { describe, expect, it } from "vitest";
import { ERROR_SNIPPET_LENGTH } from "./delivery-health";
import { redactDeliveryError, summarizeSync, syncEntityGroup } from "./user-diagnostics";

const at = (iso: string) => new Date(iso);

describe("syncEntityGroup", () => {
  it.each([
    ["prayer_logs", "data"],
    ["vault_debts", "vault"],
    ["preferences", "settings"],
    ["quran_companion_prefs", "settings"],
  ] as const)("%s → %s", (entity, group) => {
    expect(syncEntityGroup(entity)).toBe(group);
  });
});

describe("summarizeSync", () => {
  it("totals live / deleted records without the reset marker, newest first", () => {
    const summary = summarizeSync([
      { entity: "data_reset", live: 1, deleted: 0, lastServerUpdateAt: at("2026-12-20T00:00:00Z") },
      {
        entity: "zikr_progress",
        live: 2,
        deleted: 1,
        lastServerUpdateAt: at("2026-12-01T00:00:00Z"),
      },
      {
        entity: "prayer_logs",
        live: 30,
        deleted: 0,
        lastServerUpdateAt: at("2026-12-19T00:00:00Z"),
      },
      { entity: "vault_debts", live: 1, deleted: 0, lastServerUpdateAt: null },
    ]);
    expect(summary).toMatchObject({
      liveRecords: 33,
      deletedRecords: 1,
      entities: 3,
      lastServerUpdateAt: at("2026-12-19T00:00:00Z"),
    });
    expect(summary.rows.map((r) => [r.entity, r.group])).toEqual([
      ["prayer_logs", "data"],
      ["zikr_progress", "data"],
      ["vault_debts", "vault"],
    ]);
  });

  it("puts never-synced entities last, alphabetically, whatever the input order", () => {
    const summary = summarizeSync([
      { entity: "zakat_calculator", live: 1, deleted: 0, lastServerUpdateAt: null },
      { entity: "khatm", live: 1, deleted: 0, lastServerUpdateAt: null },
      { entity: "fasting", live: 1, deleted: 0, lastServerUpdateAt: at("2026-12-02T00:00:00Z") },
      { entity: "hifz", live: 1, deleted: 0, lastServerUpdateAt: at("2026-12-02T00:00:00Z") },
    ]);
    expect(summary.rows.map((r) => r.entity)).toEqual([
      "fasting",
      "hifz",
      "khatm",
      "zakat_calculator",
    ]);
    expect(summary.lastServerUpdateAt).toEqual(at("2026-12-02T00:00:00Z"));
  });

  it("handles a user with no synced data", () => {
    expect(summarizeSync([])).toEqual({
      liveRecords: 0,
      deletedRecords: 0,
      entities: 0,
      lastServerUpdateAt: null,
      rows: [],
    });
  });
});

describe("redactDeliveryError", () => {
  it("drops bracketed tokens and folds ids", () => {
    expect(
      redactDeliveryError(
        '"ExponentPushToken[AbCdEfGhIjKlMnOpQrStUv]" is not a registered push notification recipient',
      ),
    ).toBe('"ExponentPushToken[…]" is not a registered push notification recipient');
    expect(redactDeliveryError("APNs 410 Unregistered")).toBe("APNs # Unregistered");
  });

  it("is null for no error and truncates long text", () => {
    expect(redactDeliveryError(null)).toBeNull();
    expect(redactDeliveryError("x".repeat(400))).toHaveLength(ERROR_SNIPPET_LENGTH);
  });
});
