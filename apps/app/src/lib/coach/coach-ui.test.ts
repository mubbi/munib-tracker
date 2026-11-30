import type { CoachInsight } from "@munib-tracker/shared/types";
import type { TFunction } from "i18next";

import { settingHref } from "@/lib/settings/routes";

import {
  coachActionHref,
  coachCopyParams,
  coachDateLabel,
  coachEvidenceRef,
  coachGoalLabel,
  coachInsightBody,
  coachInsightTitle,
  isCoachActionAvailable,
} from "./coach-ui";

function insight(overrides: Partial<CoachInsight> = {}): CoachInsight {
  return {
    ruleId: "quran_streak",
    kind: "suggest",
    area: "salah",
    copyKey: "coach.rule.sample",
    params: {},
    ...overrides,
  };
}

/** A `t` that echoes the key and its options so assertions see exactly what was asked. */
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key}|${JSON.stringify(values)}` : key) as unknown as TFunction;

describe("coachActionHref", () => {
  it("returns null without an action", () => {
    expect(coachActionHref(insight())).toBeNull();
  });

  it("maps reminder offsets to the prayer's offset row", () => {
    const href = coachActionHref(
      insight({
        params: { prayer: "isha" },
        action: { route: "/settings/reminder-offsets", labelKey: "x" },
      }),
    );
    expect(href).toBe(settingHref("notifications.salah.offset.isha"));
  });

  it("falls back to the fajr offset row when the prayer param is not a string", () => {
    const href = coachActionHref(
      insight({
        params: { prayer: 3 },
        action: { route: "/settings/reminder-offsets", labelKey: "x" },
      }),
    );
    expect(href).toBe(settingHref("notifications.salah.offset.fajr"));
  });

  it("maps the bedtime route to the bedtime row", () => {
    expect(
      coachActionHref(insight({ action: { route: "/settings/bedtime", labelKey: "x" } })),
    ).toBe(settingHref("notifications.zikr.bedtime"));
  });

  it("passes other routes through", () => {
    expect(coachActionHref(insight({ action: { route: "/khatm", labelKey: "x" } }))).toBe("/khatm");
  });
});

describe("isCoachActionAvailable", () => {
  it("is false without an action", () => {
    expect(isCoachActionAvailable(insight(), false)).toBe(false);
  });

  it("hides phone-only routes on TV but shows them on phones", () => {
    const vault = insight({ action: { route: "/muhasabah", labelKey: "x" } });
    expect(isCoachActionAvailable(vault, true)).toBe(false);
    expect(isCoachActionAvailable(vault, false)).toBe(true);
  });

  it("keeps other routes on TV", () => {
    expect(
      isCoachActionAvailable(insight({ action: { route: "/khatm", labelKey: "x" } }), true),
    ).toBe(true);
  });
});

describe("coachEvidenceRef", () => {
  it("builds a hadith reference from a corpus id", () => {
    expect(coachEvidenceRef("bukhari:6464")).toEqual({
      kind: "hadith",
      collection: "bukhari",
      number: "6464",
      labelKey: "coach.evidenceRef.bukhari6464",
    });
  });

  it.each(["bukhari", ":12", "muslim:"])("rejects malformed id %p", (id) => {
    expect(coachEvidenceRef(id)).toBeNull();
  });
});

describe("coachCopyParams", () => {
  it("localizes prayer, weekday, date and habit params", () => {
    const out = coachCopyParams(
      { prayer: "fajr", weekday: 0, date: "2024-03-05", habit: "duha", count: 4 },
      t,
      "en-US",
      (id) => `Habit ${id}`,
    );
    expect(out).toEqual({
      prayer: "prayers.fajr",
      weekday: "Sunday",
      date: "March 5, 2024",
      habit: "Habit duha",
      count: 4,
    });
  });

  it("leaves params of the wrong type untouched", () => {
    const habitTitle = jest.fn();
    const out = coachCopyParams(
      { prayer: 1, weekday: "monday", date: 20240305, habit: 2 },
      t,
      "en-US",
      habitTitle,
    );
    expect(out).toEqual({ prayer: 1, weekday: "monday", date: 20240305, habit: 2 });
    expect(habitTitle).not.toHaveBeenCalled();
  });
});

describe("coach copy keys", () => {
  it("reads the title key with values", () => {
    expect(coachInsightTitle(insight(), t, { n: 2 })).toBe('coach.rule.sample.title|{"n":2}');
  });

  it("reads the variant body when there is one", () => {
    expect(coachInsightBody(insight({ variant: "sick" }), t, {})).toBe(
      "coach.rule.sample.body.sick|{}",
    );
  });

  it("reads the plain body without a variant", () => {
    expect(coachInsightBody(insight(), t, {})).toBe("coach.rule.sample.body|{}");
  });
});

describe("coachGoalLabel", () => {
  it("includes the localized prayer when the goal names one", () => {
    expect(coachGoalLabel({ kind: "prayer_on_time", target: 5, prayerId: "asr" }, t)).toBe(
      'coach.goal.kind.prayer_on_time|{"target":5,"prayer":"prayers.asr"}',
    );
  });

  it("uses an empty prayer otherwise", () => {
    expect(coachGoalLabel({ kind: "quran_days", target: 3 }, t)).toBe(
      'coach.goal.kind.quran_days|{"target":3,"prayer":""}',
    );
  });
});

describe("coachDateLabel", () => {
  it("formats a full local date", () => {
    expect(coachDateLabel("2025-12-31", "en-US")).toBe("December 31, 2025");
  });

  it("defaults a missing month and day to January 1st", () => {
    expect(coachDateLabel("2025", "en-US")).toBe("January 1, 2025");
  });
});
