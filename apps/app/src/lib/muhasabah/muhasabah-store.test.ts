import type { MuhasabahConfig } from "@munib-tracker/shared/types";
import { renderHook, waitFor } from "@testing-library/react-native";

import { vault } from "@/lib/vault";
import { makeMuhasabahEntry } from "@/test-support/fixtures/self-review";
import { resetVaultTestState } from "@/test-support/mocks/vault";

import { DEFAULT_MUHASABAH_CONFIG, MUHASABAH_CONFIG_ID } from "./model";
import {
  configOf,
  entriesOf,
  muhasabahActions,
  muhasabahVault,
  readMuhasabahWeekSummary,
  useMuhasabah,
} from "./muhasabah-store";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
const mockReschedule = jest.fn();
jest.mock("@/lib/notifications/reschedule", () => ({
  requestReminderReschedule: () => mockReschedule(),
}));

function items() {
  return muhasabahVault.store.getState().items;
}

function config(): MuhasabahConfig {
  return configOf(items());
}

beforeEach(async () => {
  await resetVaultTestState();
  muhasabahVault.store.setState({
    isReady: false,
    items: [],
    doc: { v: 1, items: {} },
    status: "idle",
  } as never);
  mockReschedule.mockClear();
});

describe("useMuhasabah", () => {
  it("loads the vault and exposes the config and newest-first entries", async () => {
    await muhasabahVault.actions.load();
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-20"));
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-22"));

    const { result } = await renderHook(() => useMuhasabah());

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.entries.map((e) => e.date)).toEqual(["2026-11-22", "2026-11-20"]);
    expect(result.current.config.prompts).toEqual(DEFAULT_MUHASABAH_CONFIG.prompts);
    expect(result.current.error).toBeFalsy();
  });
});

describe("muhasabahActions", () => {
  beforeEach(async () => {
    await muhasabahVault.actions.load();
  });

  it("saves a normalised config and reschedules reminders", async () => {
    await muhasabahActions.saveConfig({
      ...DEFAULT_MUHASABAH_CONFIG,
      prompts: ["anger"],
      prefs: { ...DEFAULT_MUHASABAH_CONFIG.prefs, time: "21:30" },
    });
    expect(config().prompts).toEqual(["anger", "tongue", "gaze"]);
    expect(config().prefs.time).toBe("21:30");
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });

  it("stamps the first completion only once", async () => {
    await muhasabahActions.saveEntry(
      makeMuhasabahEntry("2026-11-20"),
      new Date("2026-11-20T21:00:00.000Z"),
    );
    await muhasabahActions.saveEntry(
      makeMuhasabahEntry("2026-11-21"),
      new Date("2026-11-21T21:00:00.000Z"),
    );
    expect(config().firstCompletedAt).toBe("2026-11-20T21:00:00.000Z");
    expect(mockReschedule).toHaveBeenCalledTimes(2);
  });

  it("removes one entry or every entry, keeping the config", async () => {
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-20"));
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-21"));
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-22"));

    await muhasabahActions.removeEntry("2026-11-21");
    expect(entriesOf(items()).map((e) => e.date)).toEqual(["2026-11-22", "2026-11-20"]);

    await muhasabahActions.removeAllEntries();
    expect(entriesOf(items())).toEqual([]);
    expect(items().some((item) => item.id === MUHASABAH_CONFIG_ID)).toBe(true);
  });

  it("clears repentance text from entries that hold it and counts them", async () => {
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-20", { repentNote: "words" }));
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-21", { repented: true }));

    await expect(muhasabahActions.clearRepentNotes()).resolves.toBe(1);

    const [newer, older] = entriesOf(items());
    expect(older).toMatchObject({ date: "2026-11-20", repented: true });
    expect(older?.repentNote).toBeUndefined();
    expect(newer).toMatchObject({ date: "2026-11-21", repented: true });
  });

  it("records the reminder offer answer once", async () => {
    await muhasabahActions.answerReminderOffer();
    expect(config().reminderOfferAnswered).toBe(true);
    const put = jest.spyOn(muhasabahVault.actions, "put");
    await muhasabahActions.answerReminderOffer();
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
  });

  it("skips retention until the vault is ready", async () => {
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-01-01"));
    muhasabahVault.store.setState({ status: "locked" } as never);
    await expect(muhasabahActions.runRetention(new Date(2026, 10, 23, 12))).resolves.toBe(0);
    expect(entriesOf(items())).toHaveLength(1);
  });
});

describe("runRetention", () => {
  afterEach(() => jest.useRealTimers());

  it("deletes entries past the 90-day window as of now by default", async () => {
    await muhasabahVault.actions.load();
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-01-01"));
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-20"));
    jest.useFakeTimers({
      now: new Date(2026, 10, 23, 12),
      doNotFake: ["setImmediate", "nextTick", "setTimeout", "queueMicrotask"],
    });

    await expect(muhasabahActions.runRetention()).resolves.toBe(1);
    expect(entriesOf(items()).map((e) => e.date)).toEqual(["2026-11-20"]);
  });
});

describe("readMuhasabahWeekSummary", () => {
  it("counts the week's reviews from the vault", async () => {
    await muhasabahVault.actions.load();
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-17", { gratitude: "hidden" }));
    await muhasabahActions.saveEntry(makeMuhasabahEntry("2026-11-10"));
    const summary = await readMuhasabahWeekSummary("2026-11-16");
    expect(summary).toMatchObject({ reviewDays: 1, istighfarDays: 1 });
    expect(JSON.stringify(summary)).not.toContain("hidden");
  });

  it("is null when the vault cannot be read", async () => {
    const read = jest.spyOn(vault, "read").mockRejectedValueOnce(new Error("locked"));
    await expect(readMuhasabahWeekSummary("2026-11-16")).resolves.toBeNull();
    read.mockRestore();
  });
});
