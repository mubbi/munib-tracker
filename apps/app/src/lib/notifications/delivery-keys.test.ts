import {
  createBoundedKeySet,
  notificationDateMs,
  notificationDeliveryKey,
  reminderInboxId,
} from "./delivery-keys";

const MON_7AM = new Date(2026, 10, 30, 7, 0).getTime();
const TUE_7AM = new Date(2026, 11, 1, 7, 0).getTime();

describe("notificationDateMs", () => {
  it.each([
    ["Android ms", MON_7AM, MON_7AM],
    ["iOS seconds", MON_7AM / 1000, MON_7AM],
    ["iOS fractional seconds", MON_7AM / 1000 + 0.25, MON_7AM + 250],
  ])("normalises %s to ms", (_label, input, expected) => {
    expect(notificationDateMs(input)).toBe(expected);
  });

  it.each([undefined, null, Number.NaN, 0, -5, "1764482400"])(
    "falls back for an unusable date (%p)",
    (input) => {
      expect(notificationDateMs(input, 42)).toBe(42);
    },
  );
});

describe("notificationDeliveryKey", () => {
  it("differs between two days' deliveries of the same daily reminder", () => {
    expect(notificationDeliveryKey("morningZikr", MON_7AM)).not.toBe(
      notificationDeliveryKey("morningZikr", TUE_7AM),
    );
  });

  it("is the same for a replay of one delivery, in seconds or ms", () => {
    expect(notificationDeliveryKey("morningZikr", MON_7AM / 1000)).toBe(
      notificationDeliveryKey("morningZikr", MON_7AM),
    );
  });
});

describe("reminderInboxId", () => {
  it("adds the local day to an undated daily reminder id", () => {
    expect(reminderInboxId("os", "morningZikr", MON_7AM)).toBe("os-morningZikr:2026-11-30");
    expect(reminderInboxId("os", "morningZikr", TUE_7AM)).toBe("os-morningZikr:2026-12-01");
    expect(reminderInboxId("web", "qaza", MON_7AM)).toBe("web-qaza:2026-11-30");
  });

  it("keeps an id that already carries its day", () => {
    expect(reminderInboxId("os", "prayer:fajr:2026-11-30", MON_7AM)).toBe(
      "os-prayer:fajr:2026-11-30",
    );
  });

  it("gives every snooze delivery its own row", () => {
    const first = reminderInboxId("os", "snooze:prayer:asr:2026-11-30", MON_7AM);
    const second = reminderInboxId("os", "snooze:prayer:asr:2026-11-30", MON_7AM + 600_000);
    expect(first).toBe(`os-snooze:prayer:asr:2026-11-30@${MON_7AM}`);
    expect(second).not.toBe(first);
  });
});

describe("createBoundedKeySet", () => {
  it("reports whether a key is new", () => {
    const seen = createBoundedKeySet();
    expect(seen.add("a")).toBe(true);
    expect(seen.add("a")).toBe(false);
    expect(seen.has("a")).toBe(true);
  });

  it("forgets the oldest keys past its limit", () => {
    const seen = createBoundedKeySet(2);
    seen.add("a");
    seen.add("b");
    seen.add("c");
    expect(seen.size).toBe(2);
    expect(seen.has("a")).toBe(false);
    expect(seen.has("b")).toBe(true);
    expect(seen.has("c")).toBe(true);
  });
});
