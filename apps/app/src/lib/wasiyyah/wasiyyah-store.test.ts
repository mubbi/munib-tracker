import type { WasiyyahData } from "@munib-tracker/shared/types";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { makeDebt } from "@/lib/debts/test-fixtures";
import { resetVaultTestState } from "@/test-support/mocks/vault";

import { DEFAULT_REVIEW_INTERVAL_MONTHS } from "./review";
import { emptyWasiyyahData } from "./wasiyyah";
import {
  draftOf,
  MAX_WASIYYAH_VERSIONS,
  settingsOf,
  useWasiyyah,
  versionsOf,
  WASIYYAH_DRAFT_ID,
  WASIYYAH_SETTINGS_ID,
  wasiyyahActions,
  wasiyyahVault,
} from "./wasiyyah-store";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
const mockReschedule = jest.fn();
jest.mock("@/lib/notifications/reschedule", () => ({
  requestReminderReschedule: () => mockReschedule(),
}));

const idle = {
  isReady: false,
  items: [],
  doc: { v: 1 as const, items: {} },
  status: "idle" as const,
};

const NOW = new Date("2026-11-20T10:00:00.000Z");

function will(overrides: Partial<WasiyyahData> = {}): WasiyyahData {
  return {
    ...emptyWasiyyahData("2026-11-20", "USD"),
    testator: { name: " Aminah ", date: "2026-11-20" },
    witnesses: ["Ali", "Umar"],
    ...overrides,
  };
}

const items = () => wasiyyahVault.store.getState().items;
const settings = () => settingsOf(items());

beforeEach(async () => {
  await resetVaultTestState();
  wasiyyahVault.store.setState(idle);
  mockReschedule.mockClear();
});

describe("selectors", () => {
  it("default settings, no draft and no versions for an empty document", () => {
    expect(versionsOf([])).toEqual([]);
    expect(draftOf([])).toBeNull();
    expect(settingsOf([])).toEqual({ reviewIntervalMonths: DEFAULT_REVIEW_INTERVAL_MONTHS });
  });

  it("strips the vault bookkeeping from settings and clamps the interval", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahVault.actions.put(WASIYYAH_SETTINGS_ID, {
      kind: "settings",
      reviewIntervalMonths: 999,
      lastReviewedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(settings()).toEqual({
      reviewIntervalMonths: 60,
      lastReviewedAt: "2026-01-01T00:00:00.000Z",
    });
  });
});

describe("draft", () => {
  it("saves and discards the wizard autosave", async () => {
    await wasiyyahVault.actions.load();
    const draft = will({ executor: "Umar" });
    await wasiyyahActions.saveDraft(draft);
    expect(draftOf(items())).toEqual(draft);
    await wasiyyahActions.discardDraft();
    expect(draftOf(items())).toBeNull();
    expect(items().some((i) => i.id === WASIYYAH_DRAFT_ID)).toBe(false);
  });
});

describe("saveVersion", () => {
  it("normalizes, clears the draft, snapshots debts and reschedules", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.saveDraft(will());
    const id = await wasiyyahActions.saveVersion(
      will(),
      [makeDebt({ amount: 80 }), makeDebt({ id: "eur", amount: 50, currency: "EUR" })],
      NOW,
    );
    const [latest] = versionsOf(items());
    expect(latest).toMatchObject({ id, createdAt: NOW.toISOString() });
    expect(latest?.data.testator.name).toBe("Aminah");
    expect(draftOf(items())).toBeNull();
    expect(settings()).toEqual({
      reviewIntervalMonths: DEFAULT_REVIEW_INTERVAL_MONTHS,
      lastReviewedAt: NOW.toISOString(),
      debtsSnapshot: { total: 80, currency: "USD" },
    });
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });

  it("keeps the newest versions and prunes beyond the cap", async () => {
    await wasiyyahVault.actions.load();
    const ids: string[] = [];
    for (let i = 0; i <= MAX_WASIYYAH_VERSIONS; i += 1) {
      ids.push(await wasiyyahActions.saveVersion(will(), [], new Date(Date.UTC(2026, 0, 1 + i))));
    }
    const versions = versionsOf(items());
    expect(versions).toHaveLength(MAX_WASIYYAH_VERSIONS);
    expect(versions[0]?.id).toBe(ids[ids.length - 1]);
    expect(versions.some((v) => v.id === ids[0])).toBe(false);
  });

  it("uses the real clock when no time is passed", async () => {
    await wasiyyahVault.actions.load();
    const before = Date.now();
    await wasiyyahActions.saveVersion(will(), []);
    const createdAt = Date.parse(versionsOf(items())[0]?.createdAt ?? "");
    expect(createdAt).toBeGreaterThanOrEqual(before);
  });
});

describe("deleteVersion", () => {
  it("removes the version and reschedules", async () => {
    await wasiyyahVault.actions.load();
    const id = await wasiyyahActions.saveVersion(will(), [], NOW);
    mockReschedule.mockClear();
    await wasiyyahActions.deleteVersion(id);
    expect(versionsOf(items())).toEqual([]);
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });
});

describe("markReviewed", () => {
  it("without any version or snapshot only records the review time", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.markReviewed([makeDebt()], NOW);
    expect(settings()).toEqual({
      reviewIntervalMonths: DEFAULT_REVIEW_INTERVAL_MONTHS,
      lastReviewedAt: NOW.toISOString(),
    });
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });

  it("re-snapshots debts in the latest version's currency and clears a noticed change", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.saveVersion(will({ currency: "EUR" }), [], NOW);
    await wasiyyahVault.actions.put(WASIYYAH_SETTINGS_ID, {
      kind: "settings",
      ...settings(),
      debtsChangeNoticedOn: "2026-11-25",
    });
    const later = new Date("2026-11-30T10:00:00.000Z");
    await wasiyyahActions.markReviewed([makeDebt({ amount: 40, currency: "EUR" })], later);
    expect(settings()).toEqual({
      reviewIntervalMonths: DEFAULT_REVIEW_INTERVAL_MONTHS,
      lastReviewedAt: later.toISOString(),
      debtsSnapshot: { total: 40, currency: "EUR" },
    });
  });

  it("falls back to the stored snapshot currency when no version exists", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahVault.actions.put(WASIYYAH_SETTINGS_ID, {
      kind: "settings",
      reviewIntervalMonths: 6,
      debtsSnapshot: { total: 0, currency: "GBP" },
    });
    await wasiyyahActions.markReviewed([makeDebt({ amount: 12, currency: "GBP" })]);
    expect(settings().debtsSnapshot).toEqual({ total: 12, currency: "GBP" });
    expect(settings().reviewIntervalMonths).toBe(6);
    expect(settings().lastReviewedAt).toEqual(expect.any(String));
  });
});

describe("setReviewInterval", () => {
  it("clamps and stores the interval, then reschedules", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.setReviewInterval(0);
    expect(settings().reviewIntervalMonths).toBe(1);
    await wasiyyahActions.setReviewInterval(6);
    expect(settings().reviewIntervalMonths).toBe(6);
    expect(mockReschedule).toHaveBeenCalledTimes(2);
  });
});

describe("noteDebtsChange", () => {
  it("loads the vault first and is a no-op without a saved wasiyyah", async () => {
    await expect(wasiyyahActions.noteDebtsChange([makeDebt()], NOW)).resolves.toBe(false);
    expect(wasiyyahVault.store.getState().isReady).toBe(true);
  });

  it("is a no-op while the vault is not ready (locked)", async () => {
    wasiyyahVault.store.setState({ ...idle, isReady: true, status: "locked" });
    await expect(wasiyyahActions.noteDebtsChange([makeDebt()], NOW)).resolves.toBe(false);
  });

  it("is a no-op when the saved version has no debts snapshot", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.saveVersion(will(), [], NOW);
    await wasiyyahVault.actions.put(WASIYYAH_SETTINGS_ID, {
      kind: "settings",
      reviewIntervalMonths: 12,
    });
    await expect(wasiyyahActions.noteDebtsChange([makeDebt()], NOW)).resolves.toBe(false);
  });

  it("notes a >20% change once, then stays quiet until the next review", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.saveVersion(will(), [makeDebt({ amount: 100 })], NOW);
    // A small move is ignored.
    await expect(wasiyyahActions.noteDebtsChange([makeDebt({ amount: 110 })], NOW)).resolves.toBe(
      false,
    );
    const noticedAt = new Date(2026, 10, 22, 12);
    await expect(
      wasiyyahActions.noteDebtsChange([makeDebt({ amount: 200 })], noticedAt),
    ).resolves.toBe(true);
    expect(settings().debtsChangeNoticedOn).toBe("2026-11-22");
    await expect(
      wasiyyahActions.noteDebtsChange([makeDebt({ amount: 400 })], noticedAt),
    ).resolves.toBe(false);
  });

  it("stamps today's date when no time is passed", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.saveVersion(will(), [makeDebt({ amount: 100 })], NOW);
    await expect(wasiyyahActions.noteDebtsChange([makeDebt({ amount: 300 })])).resolves.toBe(true);
    expect(settings().debtsChangeNoticedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("useWasiyyah", () => {
  it("loads the vault and exposes versions, draft and settings", async () => {
    const { result } = await renderHook(() => useWasiyyah());
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current).toMatchObject({
      versions: [],
      draft: null,
      settings: { reviewIntervalMonths: DEFAULT_REVIEW_INTERVAL_MONTHS },
      status: "ready",
    });
    await act(async () => {
      await wasiyyahActions.saveVersion(will(), [], NOW);
    });
    expect(result.current.versions).toHaveLength(1);
    expect(result.current.settings.lastReviewedAt).toBe(NOW.toISOString());
  });
});
