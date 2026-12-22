import type { ZikrItem, ZikrProgress } from "@munib-tracker/shared/types";

import type { CustomZikrList, ZikrListCustomization } from "@/lib/zikr-lists";
import type { CustomAdhkar } from "@/stores/custom-adhkar-store";
import type { CustomTasbeeh } from "@/stores/custom-tasbeeh-store";

/** A user-made tasbeeh counter (custom-tasbeeh store / blob sync). */
export function buildCustomTasbeeh(overrides: Partial<CustomTasbeeh> = {}): CustomTasbeeh {
  return {
    id: "tasbeeh-1",
    title: "SubhanAllah",
    description: "",
    target: 33,
    count: 0,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

/** A user-authored adhkar entry (custom-adhkar store / blob sync). */
export function buildCustomAdhkar(overrides: Partial<CustomAdhkar> = {}): CustomAdhkar {
  return {
    id: "adhkar-1",
    title: "Morning reminder",
    arabic: "",
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

/** A bundled-style zikr row item (morning category, recite 3×). */
export function buildZikrItem(overrides: Partial<ZikrItem> = {}): ZikrItem {
  return {
    id: "morning-bismillah",
    categoryId: "morning",
    title: "Bismillah",
    arabic: "",
    transliteration: "Bismillah",
    translation: "",
    targetCount: 3,
    ...overrides,
  };
}

/** A stored zikr count (ZikrRepository): `morning-bismillah` on `2026-07-06`, 3 of 3 (completed). */
export function buildZikrProgress(overrides: Partial<ZikrProgress> = {}): ZikrProgress {
  return {
    id: `zikr-${overrides.zikrId ?? "morning-bismillah"}-${overrides.date ?? "2026-07-06"}`,
    zikrId: "morning-bismillah",
    date: "2026-07-06",
    count: 3,
    target: 3,
    completed: true,
    updatedAt: "2026-07-06T06:00:00.000Z",
    ...overrides,
  };
}

/** Edits to a built-in adhkar list (zikr-lists store / `zikrByCategory`). Unchanged by default. */
export function buildZikrListCustomization(
  overrides: Partial<ZikrListCustomization> = {},
): ZikrListCustomization {
  return {
    categoryId: "morning",
    hidden: [],
    targets: {},
    extras: [],
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

/** A user-made adhkar list (zikr-lists store / blob sync). Empty by default. */
export function buildCustomZikrList(overrides: Partial<CustomZikrList> = {}): CustomZikrList {
  return {
    id: "zlist_1",
    title: "After Salah",
    items: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}
