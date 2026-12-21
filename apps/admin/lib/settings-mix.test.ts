import { describe, expect, it } from "vitest";
import {
  assertSafePath,
  countryLabel,
  type DistributionRow,
  fieldsByGroup,
  foldDistribution,
  humanizeCode,
  JSON_NULL_MARKER,
  MAX_BARS,
  MIN_BUCKET_PEOPLE,
  MORE_BUCKET_LABEL,
  OTHER_BUCKET_LABEL,
  SETTING_FIELDS,
  SETTING_GROUP_TITLES,
  type SettingField,
} from "./settings-mix";

function field(key: string): SettingField {
  const found = SETTING_FIELDS.find((f) => f.key === key);
  if (!found) throw new Error(`missing field ${key}`);
  return found;
}

const rows = (...entries: [string | null, number][]): DistributionRow[] =>
  entries.map(([value, people]) => ({ value, people }));

describe("foldDistribution", () => {
  const plain = { label: undefined, notSetLabel: undefined };

  it("sorts visible buckets by people, then label", () => {
    const bars = foldDistribution(plain, rows(["b", 12], ["c", 40], ["a", 12]));
    expect(bars.map((b) => [b.label, b.value])).toEqual([
      ["C", 40],
      ["A", 12],
      ["B", 12],
    ]);
  });

  it("folds every bucket under the threshold into one Other bar", () => {
    const bars = foldDistribution(
      plain,
      rows(["dark", 30], ["light", MIN_BUCKET_PEOPLE], ["sepia", 9], ["neon", 1]),
    );
    expect(bars).toEqual([
      { label: "Dark", value: 30 },
      { label: "Light", value: MIN_BUCKET_PEOPLE },
      { label: OTHER_BUCKET_LABEL, value: 10, folded: true },
    ]);
  });

  it("never shows a small bucket on its own, even when it is the only one", () => {
    expect(foldDistribution(plain, rows(["rare", 3]))).toEqual([
      { label: OTHER_BUCKET_LABEL, value: 3, folded: true },
    ]);
  });

  it("keeps Not set separate and last, with the field's wording", () => {
    const bars = foldDistribution(
      field("colorMode"),
      rows([null, 4], ["dark", 20], ["", 1], ["light", 2]),
    );
    expect(bars).toEqual([
      { label: "Dark", value: 20 },
      { label: OTHER_BUCKET_LABEL, value: 2, folded: true },
      { label: "System (default)", value: 5 },
    ]);
    expect(foldDistribution(plain, rows([null, 3])).at(-1)?.label).toBe("Not set");
  });

  it("caps named bars and merges the overflow into a neutral Other bar", () => {
    const many = Array.from({ length: MAX_BARS + 3 }, (_, i): [string, number] => [
      `v${i}`,
      100 - i,
    ]);
    const bars = foldDistribution(plain, rows(...many, ["tiny", 2]));
    expect(bars).toHaveLength(MAX_BARS + 1);
    expect(bars.at(-1)).toEqual({
      label: MORE_BUCKET_LABEL,
      value: 100 - MAX_BARS + (100 - MAX_BARS - 1) + (100 - MAX_BARS - 2) + 2,
      folded: true,
    });
  });

  it("ignores empty buckets and returns nothing when nobody holds the setting", () => {
    expect(foldDistribution(plain, rows(["x", 0]))).toEqual([]);
    expect(foldDistribution(plain, [])).toEqual([]);
  });

  it("uses each field's readable labels", () => {
    const label = (key: string, code: string) =>
      foldDistribution(field(key), rows([code, 50]))[0]?.label;
    expect(label("method", "Karachi")).toBe("Karachi (University of Islamic Sciences)");
    expect(label("method", "SomethingNew")).toBe("Something new");
    expect(label("asrMadhab", "hanafi")).toBe("Hanafi Asr (later)");
    expect(label("madhhab", JSON_NULL_MARKER)).toBe("All views side by side");
    expect(label("madhhab", "shafii")).toBe("Shafi'i");
    expect(label("highLatitudeRule", "MiddleOfTheNight")).toBe("Middle of the night");
    expect(label("showTajweed", "true")).toBe("On");
    expect(label("showArabic", "false")).toBe("Off");
    expect(label("prayerAdjustments", "customised")).toBe("Customised");
    expect(label("quickActionOrder", "default")).toBe("Default");
    expect(label("countryCode", "PK")).toBe("Pakistan (PK)");
  });
});

describe("humanizeCode", () => {
  it.each([
    ["MiddleOfTheNight", "Middle of the night"],
    ["madani-15", "Madani 15"],
    ["show_all", "Show all"],
    ["dark", "Dark"],
    ["---", "---"],
  ])("%s → %s", (code, expected) => {
    expect(humanizeCode(code)).toBe(expected);
  });
});

describe("countryLabel", () => {
  it("names 2-letter region codes, case-insensitively", () => {
    expect(countryLabel("gb")).toBe("United Kingdom (GB)");
  });

  it("shows anything else as-is", () => {
    expect(countryLabel("Pakistan")).toBe("Pakistan");
    expect(countryLabel("PAK")).toBe("PAK");
    expect(countryLabel("P1")).toBe("P1");
  });
});

describe("SETTING_FIELDS", () => {
  it("has unique keys and only SQL-safe paths", () => {
    const keys = SETTING_FIELDS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain("holders"); // reserved for the per-entity total row
    for (const f of SETTING_FIELDS) {
      expect(() => assertSafePath(f.path), f.key).not.toThrow();
      expect(() => assertSafePath([f.key]), f.key).not.toThrow();
    }
  });

  it("never reads coordinates, place names or other free text", () => {
    const forbidden = /^(latitude|longitude|label|city|country|name|displayName|intention)$/i;
    for (const f of SETTING_FIELDS) {
      for (const segment of f.path) expect(segment, f.key).not.toMatch(forbidden);
    }
  });

  it("reads blob entities under value and preferences at the root", () => {
    for (const f of SETTING_FIELDS) {
      if (f.entity === "preferences") expect(f.path[0], f.key).not.toBe("value");
      else expect(f.path[0], f.key).toBe("value");
    }
  });
});

describe("assertSafePath", () => {
  it.each([[[]], [["value", "a'b"]], [["1abc"]], [["a}"]], [["a,b"]]])("rejects %j", (path) => {
    expect(() => assertSafePath(path)).toThrow(/Unsafe settings path/);
  });
});

describe("fieldsByGroup", () => {
  it("follows the group order and keeps field order within each group", () => {
    const groups = fieldsByGroup();
    expect(groups.map((g) => g.group)).toEqual(Object.keys(SETTING_GROUP_TITLES));
    expect(groups.flatMap((g) => g.fields)).toHaveLength(SETTING_FIELDS.length);
    expect(groups[0]?.fields.map((f) => f.key)).toEqual(["locale", "translationLocale"]);
  });

  it("drops groups with no fields", () => {
    expect(fieldsByGroup([field("toursSeen")]).map((g) => g.group)).toEqual(["tours"]);
  });
});
