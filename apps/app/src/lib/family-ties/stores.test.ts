import type { MuhasabahConfig } from "@munib-tracker/shared/types";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON } from "@/db/store";
import {
  muhasabahActions,
  muhasabahVault,
  readMuhasabahWeekSummary,
} from "@/lib/muhasabah/muhasabah-store";
import { vault } from "@/lib/vault";
import { makeMuhasabahEntry } from "@/test-support/fixtures/self-review";
import { resetVaultTestState } from "@/test-support/mocks/vault";

import {
  familyTiesActions,
  logsOf,
  readFamilyTiesSummary,
  relativesOf,
  relativesVault,
  settingsOf,
  useFamilyTies,
  useRelative,
} from "./family-ties-store";
import { DEFAULT_FAMILY_TIES_SETTINGS, FAMILY_TIES_SETTINGS_ID } from "./model";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
const mockReschedule = jest.fn();
jest.mock("@/lib/notifications/reschedule", () => ({
  requestReminderReschedule: () => mockReschedule(),
}));

function resetStore(store: typeof relativesVault.store | typeof muhasabahVault.store) {
  store.setState({ isReady: false, items: [], doc: { v: 1, items: {} }, status: "idle" } as never);
}

beforeEach(async () => {
  await resetVaultTestState();
  resetStore(relativesVault.store);
  resetStore(muhasabahVault.store);
  mockReschedule.mockClear();
});

describe("family ties store (vault `relatives`)", () => {
  it("stores names and numbers encrypted and reschedules reminders", async () => {
    await relativesVault.actions.load();
    await familyTiesActions.addRelative({
      name: "Aunt Khadijah",
      kinship: "aunt_maternal",
      phone: "+44 7700 900123",
      cadenceDays: 30,
    });
    const raw = JSON.stringify(await readJSON(DB_KEYS.vaultRelatives, null));
    expect(raw).not.toContain("Khadijah");
    expect(raw).not.toContain("7700");
    expect(mockReschedule).toHaveBeenCalled();
  });

  it("logs contacts (dua rule), recomputes on log removal, removes history with the relative", async () => {
    await relativesVault.actions.load();
    const id = await familyTiesActions.addRelative({
      name: "Yusuf",
      kinship: "sibling",
      cadenceDays: 7,
    });
    await familyTiesActions.logContact(id, "call", "2026-11-20");
    await familyTiesActions.logContact(id, "dua", "2026-11-22");
    let items = relativesVault.store.getState().items;
    expect(relativesOf(items)[0]?.lastContact).toEqual({ date: "2026-11-20", kind: "call" });
    expect(logsOf(items)).toHaveLength(2);

    const callLog = logsOf(items).find((l) => l.contact === "call");
    await familyTiesActions.removeLog(callLog?.id ?? "");
    items = relativesVault.store.getState().items;
    // Only the dua is left, which doesn't count as contact for a 7-day cadence.
    expect(relativesOf(items)[0]?.lastContact).toBeUndefined();

    await familyTiesActions.removeRelative(id);
    items = relativesVault.store.getState().items;
    expect(relativesOf(items)).toHaveLength(0);
    expect(logsOf(items)).toHaveLength(0);
  });

  it("clears optional fields on update", async () => {
    await relativesVault.actions.load();
    const id = await familyTiesActions.addRelative({
      name: "Umar",
      kinship: "cousin",
      cadenceDays: 60,
      phone: "123456",
      notes: "x",
    });
    await familyTiesActions.updateRelative(id, {
      name: "Umar",
      kinship: "cousin",
      cadenceDays: 45,
    });
    const r = relativesOf(relativesVault.store.getState().items)[0];
    expect(r).toMatchObject({ cadenceDays: 45 });
    expect(r?.phone).toBeUndefined();
    expect(r?.notes).toBeUndefined();
  });

  it("exposes a counts-only summary", async () => {
    await relativesVault.actions.load();
    await familyTiesActions.addRelative({ name: "Mum", kinship: "mother", cadenceDays: 2 });
    const summary = await readFamilyTiesSummary("2099-01-01");
    expect(summary).toMatchObject({ tracked: 1, dueCount: 1, parentDue: true });
    expect(JSON.stringify(summary)).not.toContain("Mum");
  });
});

describe("muhasabah store (vault `muhasabah`)", () => {
  it("saves entries encrypted, stamps the first completion and reschedules", async () => {
    await muhasabahVault.actions.load();
    await muhasabahActions.saveEntry(
      makeMuhasabahEntry("2026-11-23", { repentNote: "very private" }),
      new Date("2026-11-23T21:00:00.000Z"),
    );
    const raw = JSON.stringify(await readJSON(DB_KEYS.vaultMuhasabah, null));
    expect(raw).not.toContain("very private");
    const config = muhasabahVault.store.getState().items.find((i) => i.kind === "config") as
      | MuhasabahConfig
      | undefined;
    expect(config?.firstCompletedAt).toBe("2026-11-23T21:00:00.000Z");
    expect(mockReschedule).toHaveBeenCalled();
  });

  it("deletes entries past the retention window", async () => {
    await muhasabahVault.actions.load();
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-01-01"));
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-20"));
    const removed = await muhasabahActions.runRetention(new Date(2026, 10, 23, 12));
    expect(removed).toBe(1);
    const dates = muhasabahVault.store
      .getState()
      .items.filter((i) => i.kind === "entry")
      .map((i) => (i as { date: string }).date);
    expect(dates).toEqual(["2026-11-20"]);
  });

  it("weekly summary for the coach has counts only", async () => {
    await muhasabahVault.actions.load();
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-17", { gratitude: "hidden" }));
    const summary = await readMuhasabahWeekSummary("2026-11-16");
    expect(summary).toMatchObject({ reviewDays: 1, istighfarDays: 1 });
    expect(JSON.stringify(summary)).not.toContain("hidden");
  });
});

describe("family ties store — edge cases", () => {
  const items = () => relativesVault.store.getState().items;

  beforeEach(async () => {
    await relativesVault.actions.load();
  });

  it("sorts relatives by name and keeps paused / deceased flags", async () => {
    await familyTiesActions.addRelative({
      name: "  Zainab ",
      kinship: "sibling",
      cadenceDays: 7,
      paused: true,
    });
    await familyTiesActions.addRelative({
      name: "Ahmad",
      kinship: "father",
      cadenceDays: 2,
      deceased: true,
    });
    expect(relativesOf(items()).map((r) => [r.name, r.paused, r.deceased])).toEqual([
      ["Ahmad", undefined, true],
      ["Zainab", true, undefined],
    ]);
  });

  it("orders same-day logs by most recent edit", async () => {
    const id = await familyTiesActions.addRelative({ name: "A", kinship: "other", cadenceDays: 7 });
    jest.useFakeTimers({
      now: new Date("2026-11-20T08:00:00.000Z"),
      doNotFake: ["setImmediate", "nextTick"],
    });
    try {
      await familyTiesActions.logContact(id, "call", "2026-11-20");
      jest.setSystemTime(new Date("2026-11-20T09:00:00.000Z"));
      await familyTiesActions.logContact(id, "visit", "2026-11-20");
    } finally {
      jest.useRealTimers();
    }
    expect(logsOf(items()).map((l) => l.contact)).toEqual(["visit", "call"]);
  });

  it("logs contacts on today's date by default", async () => {
    const id = await familyTiesActions.addRelative({ name: "A", kinship: "other", cadenceDays: 7 });
    jest.useFakeTimers({
      now: new Date(2026, 10, 21, 12),
      doNotFake: ["setImmediate", "nextTick"],
    });
    try {
      await familyTiesActions.logContact(id, "call");
    } finally {
      jest.useRealTimers();
    }
    expect(logsOf(items())[0]?.date).toBe("2026-11-21");
  });

  it("ignores updates and contacts for unknown, removed or non-relative ids", async () => {
    await familyTiesActions.saveSettings({ digestWeekday: 1, digestTime: "08:30" });
    const before = relativesVault.store.getState().doc;
    await familyTiesActions.updateRelative("missing", {
      name: "X",
      kinship: "other",
      cadenceDays: 7,
    });
    await familyTiesActions.updateRelative(FAMILY_TIES_SETTINGS_ID, {
      name: "X",
      kinship: "other",
      cadenceDays: 7,
    });
    await expect(familyTiesActions.logContact("missing", "call", "2026-11-20")).resolves.toBeNull();
    await familyTiesActions.removeLog("missing");
    expect(relativesVault.store.getState().doc).toBe(before);
  });

  it("keeps the remaining last contact when one of several logs is removed", async () => {
    const id = await familyTiesActions.addRelative({ name: "A", kinship: "other", cadenceDays: 7 });
    await familyTiesActions.logContact(id, "visit", "2026-11-10");
    const newest = await familyTiesActions.logContact(id, "call", "2026-11-20");
    await familyTiesActions.removeLog(newest ?? "");
    expect(relativesOf(items())[0]?.lastContact).toEqual({ date: "2026-11-10", kind: "visit" });
  });

  it("removes an orphaned log without touching a relative", async () => {
    const id = await familyTiesActions.addRelative({ name: "A", kinship: "other", cadenceDays: 7 });
    const logId = await familyTiesActions.logContact(id, "call", "2026-11-20");
    await relativesVault.actions.remove(id);
    mockReschedule.mockClear();
    await familyTiesActions.removeLog(logId ?? "");
    expect(logsOf(items())).toEqual([]);
    expect(mockReschedule).not.toHaveBeenCalled();
  });

  it("saves normalized digest settings and reschedules", async () => {
    expect(settingsOf(items())).toEqual(DEFAULT_FAMILY_TIES_SETTINGS);
    await familyTiesActions.saveSettings({ digestWeekday: 9, digestTime: "07:15" });
    expect(settingsOf(items())).toEqual({
      type: "settings",
      digestWeekday: DEFAULT_FAMILY_TIES_SETTINGS.digestWeekday,
      digestTime: "07:15",
    });
    expect(mockReschedule).toHaveBeenCalled();
  });

  it("summarizes as of today by default, and returns null when the vault can't be read", async () => {
    await familyTiesActions.addRelative({ name: "Mum", kinship: "mother", cadenceDays: 2 });
    jest.useFakeTimers({
      now: new Date(2026, 10, 25, 12),
      doNotFake: ["setImmediate", "nextTick"],
    });
    try {
      await expect(readFamilyTiesSummary()).resolves.toMatchObject({
        tracked: 1,
        asOf: "2026-11-25",
      });
    } finally {
      jest.useRealTimers();
    }
    const read = jest.spyOn(vault, "read").mockRejectedValueOnce(new Error("locked"));
    await expect(readFamilyTiesSummary("2026-11-25")).resolves.toBeNull();
    read.mockRestore();
  });
});

describe("family ties hooks", () => {
  it("useFamilyTies loads the vault and exposes relatives, logs and settings", async () => {
    await relativesVault.actions.load();
    const id = await familyTiesActions.addRelative({
      name: "Ali",
      kinship: "sibling",
      cadenceDays: 7,
    });
    await familyTiesActions.logContact(id, "call", "2026-11-20");
    relativesVault.store.setState({ isReady: false, status: "idle" } as never);

    const { result } = await renderHook(() => useFamilyTies());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.relatives.map((r) => r.name)).toEqual(["Ali"]);
    expect(result.current.logs.map((l) => l.contact)).toEqual(["call"]);
    expect(result.current.settings).toEqual(DEFAULT_FAMILY_TIES_SETTINGS);
    expect(result.current.error).toBeNull();
  });

  it("useRelative returns a relative by id, and nothing for logs or a missing id", async () => {
    await relativesVault.actions.load();
    const id = await familyTiesActions.addRelative({
      name: "Ali",
      kinship: "sibling",
      cadenceDays: 7,
    });
    const logId = await familyTiesActions.logContact(id, "call", "2026-11-20");

    const { result, rerender } = await renderHook(({ relId }) => useRelative(relId), {
      initialProps: { relId: id as string | undefined },
    });
    expect(result.current?.name).toBe("Ali");
    await act(async () => rerender({ relId: logId ?? "" }));
    expect(result.current).toBeUndefined();
    await act(async () => rerender({ relId: undefined }));
    expect(result.current).toBeUndefined();
  });
});
