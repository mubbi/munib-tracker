import type { FiqhPreferences } from "@munib-tracker/shared/fiqh";

import { preferencesStore } from "@/stores/preferences-store";

import {
  advancedCount,
  FIQH_CUSTOM_NUMERIC,
  initialCustomValue,
  madhhabSummary,
  overrideChoiceOf,
  schoolDefaultFor,
  setFiqhCustomValue,
  setFiqhOverride,
  usedInRoute,
  whereThisApplies,
  withCustomValue,
  withOverride,
} from "./fiqh-settings";

const t = ((key: string) => key) as never;

function prefs(overrides: Partial<FiqhPreferences> = {}): FiqhPreferences {
  return { madhhab: "hanafi", ...overrides } as FiqhPreferences;
}

function spyUpdate(): jest.SpyInstance {
  return jest.spyOn(preferencesStore.getState(), "update").mockResolvedValue(undefined);
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe("overrideChoiceOf", () => {
  it("inherits when there is no overrides map or no key for the domain", () => {
    expect(overrideChoiceOf(prefs(), "travel")).toBe("inherit");
    expect(overrideChoiceOf(prefs({ madhhabOverrides: { salah: "shafii" } }), "travel")).toBe(
      "inherit",
    );
  });

  it("maps null to all views and a valid school to itself", () => {
    expect(overrideChoiceOf(prefs({ madhhabOverrides: { travel: null } }), "travel")).toBe("all");
    expect(overrideChoiceOf(prefs({ madhhabOverrides: { travel: "maliki" } }), "travel")).toBe(
      "maliki",
    );
  });

  it("treats a malformed stored value as inherit", () => {
    const p = prefs({ madhhabOverrides: { travel: "zahiri" as never } });
    expect(overrideChoiceOf(p, "travel")).toBe("inherit");
  });
});

describe("withOverride", () => {
  it("removes the key on inherit, stores null for all and the school otherwise", () => {
    expect(withOverride({ travel: "hanafi" }, "travel", "inherit")).toEqual({});
    expect(withOverride(undefined, "travel", "all")).toEqual({ travel: null });
    expect(withOverride({ salah: null }, "travel", "hanbali")).toEqual({
      salah: null,
      travel: "hanbali",
    });
  });
});

describe("store write paths", () => {
  it("setFiqhOverride patches madhhabOverrides from the current prefs", async () => {
    const update = spyUpdate();
    preferencesStore.setState({
      prefs: { ...preferencesStore.getState().prefs, madhhabOverrides: { salah: "shafii" } },
    });
    await setFiqhOverride("travel", "all");
    expect(update).toHaveBeenCalledWith({ madhhabOverrides: { salah: "shafii", travel: null } });
  });

  it("setFiqhCustomValue patches fiqhCustom from the current prefs", async () => {
    const update = spyUpdate();
    preferencesStore.setState({
      prefs: { ...preferencesStore.getState().prefs, fiqhCustom: { residencyDays: 4 } },
    });
    await setFiqhCustomValue("qasrDistanceKm", 80);
    expect(update).toHaveBeenCalledWith({
      fiqhCustom: { residencyDays: 4, qasrDistanceKm: 80 },
    });
  });
});

describe("schoolDefaultFor / initialCustomValue", () => {
  it.each([
    ["qasrDistanceKm", "travel", 77],
    ["residencyDays", "travel", 15],
    ["haydMaxDays", "taharah", 10],
    ["nifasMaxDays", "taharah", 40],
  ] as const)("reads the Hanafi %s", (key, domain, expected) => {
    expect(schoolDefaultFor(prefs(), key, domain)).toBe(expected);
  });

  it("ignores custom values when reading the school default", () => {
    const p = prefs({ fiqhCustom: { nifasMaxDays: 50 } });
    expect(schoolDefaultFor(p, "nifasMaxDays", "taharah")).toBe(40);
  });

  it("returns null when the domain shows all views", () => {
    expect(schoolDefaultFor(prefs({ madhhab: null }), "residencyDays", "travel")).toBeNull();
  });

  it("starts from the school value, else the lowest school value", () => {
    expect(initialCustomValue(prefs(), "residencyDays", "travel")).toBe(15);
    expect(initialCustomValue(prefs({ madhhab: null }), "residencyDays", "travel")).toBe(4);
  });

  it("lists numeric keys in display order", () => {
    expect(FIQH_CUSTOM_NUMERIC.map((n) => n.key)).toEqual([
      "qasrDistanceKm",
      "residencyDays",
      "haydMaxDays",
      "nifasMaxDays",
    ]);
  });
});

describe("withCustomValue", () => {
  it("clears a key with undefined", () => {
    expect(
      withCustomValue({ residencyDays: 4, haydMaxDays: 10 }, "residencyDays", undefined),
    ).toEqual({ haydMaxDays: 10 });
  });

  it("ignores an out-of-range value instead of clamping it", () => {
    expect(withCustomValue({ residencyDays: 4 }, "residencyDays", 99)).toEqual({
      residencyDays: 4,
    });
    expect(withCustomValue(undefined, "residencyDays", 99)).toEqual({});
  });

  it("sets an in-range value on a sanitized copy", () => {
    expect(withCustomValue(undefined, "nisabBasis", "gold")).toEqual({ nisabBasis: "gold" });
  });
});

describe("advancedCount", () => {
  it("counts overrides plus valid custom values", () => {
    expect(advancedCount(prefs())).toBe(0);
    const p = prefs({
      madhhabOverrides: { travel: null, salah: "shafii" },
      fiqhCustom: { residencyDays: 4, haydMaxDays: 999 },
    });
    expect(advancedCount(p)).toBe(3);
  });
});

describe("madhhabSummary", () => {
  it("summarises all views, a school and an unset value", () => {
    expect(madhhabSummary(null, t)).toBe("fiqh.allViews");
    expect(madhhabSummary("maliki", t)).toBe("fiqh.school.maliki");
    expect(madhhabSummary(undefined, t)).toBe("zakat.fiqh.basisNotSet");
    expect(madhhabSummary("zahiri" as never, t)).toBe("zakat.fiqh.basisNotSet");
  });
});

describe("usedInRoute", () => {
  it.each([
    ["/(tabs)/index#hero", "/"],
    ["/(tabs)", "/"],
    ["/(tabs)/tracker#qaza", "/tracker"],
    ["/settings/fiqh", "/settings/fiqh"],
  ])("%s → %s", (entry, expected) => {
    expect(usedInRoute(entry)).toBe(expected);
  });
});

describe("whereThisApplies", () => {
  it("groups catalogued differences by domain with deep links and no empty groups", () => {
    const groups = whereThisApplies();
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.items.length).toBeGreaterThan(0);
      for (const item of group.items) {
        expect(item.route.startsWith("/")).toBe(true);
        expect(item.route).not.toContain("#");
        expect(item.route).not.toContain("(tabs)");
      }
    }
  });
});
