import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";

import i18n from "@/i18n";
import { computeQasr, computeQasrAllSchools, type QasrResult } from "@/lib/qasr-calculator";
import { lastCallArgs } from "@/test-support/mock-calls";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import {
  EMPTY_QASR_ANSWERS,
  type QasrAnswers,
  QasrCalculatorCard,
  QasrQuestions,
  QasrVerdict,
  qasrInputFrom,
} from "./qasr-calculator";

const mockMadhhab = {
  resolved: {
    school: null as string | null,
    rules: null as object | null,
    customKeys: [] as string[],
  },
  travelRules: null as { travel: { residencyExcludesTravelDays: boolean } } | null,
};

jest.mock("@/hooks/use-madhhab", () => ({
  useMadhhab: () => ({
    resolve: () => mockMadhhab.resolved,
    rules: () => mockMadhhab.travelRules,
  }),
}));

jest.mock("@/lib/qasr-calculator", () => ({
  ...jest.requireActual("@/lib/qasr-calculator"),
  computeQasr: jest.fn(),
  computeQasrAllSchools: jest.fn(),
}));

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);

function result(overrides: Partial<QasrResult> = {}): QasrResult {
  return {
    traveller: "yes",
    distanceKm: 100,
    thresholdKm: [77, 88],
    qasrStatus: "wajib",
    residentOnArrival: false,
    residencyDays: 15,
    residencyRule: "gte",
    jam: "not_allowed",
    rawatib: "optional",
    ...overrides,
  } as QasrResult;
}

const TRIP: QasrAnswers = { distance: "120", unit: "km", stayDays: "3", hajj: false };

beforeEach(() => {
  jest.mocked(computeQasr).mockReset();
  jest.mocked(computeQasrAllSchools).mockReset();
  mockMadhhab.resolved = { school: null, rules: null, customKeys: [] };
  mockMadhhab.travelRules = null;
});

describe("qasrInputFrom", () => {
  it("returns null for an empty or non-positive distance", () => {
    expect(qasrInputFrom(EMPTY_QASR_ANSWERS)).toBeNull();
    expect(qasrInputFrom({ ...TRIP, distance: "0" })).toBeNull();
  });

  it("parses distance and stay, defaulting an empty stay to 0", () => {
    expect(qasrInputFrom({ ...TRIP, unit: "mi", hajj: true })).toEqual({
      distance: 120,
      unit: "mi",
      stayDays: 3,
      hajj: true,
    });
    expect(qasrInputFrom({ ...TRIP, stayDays: "" })?.stayDays).toBe(0);
  });
});

function Harness({
  initial = EMPTY_QASR_ANSWERS,
  onChange,
  fullDaysHint = false,
}: {
  initial?: QasrAnswers;
  onChange: (next: QasrAnswers) => void;
  fullDaysHint?: boolean;
}) {
  const [answers, setAnswers] = useState(initial);
  return (
    <QasrQuestions
      answers={answers}
      fullDaysHint={fullDaysHint}
      onChange={(next) => {
        onChange(next);
        setAnswers(next);
      }}
    />
  );
}

describe("QasrQuestions", () => {
  it("formats typed distance and stay values and keeps the other answers", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<Harness onChange={onChange} />);

    await fireEvent.changeText(screen.getByLabelText(t("travel.qasrCalc.distanceLabel")), "12.55");
    expect(lastCallArgs(onChange)[0]).toEqual({ ...EMPTY_QASR_ANSWERS, distance: "12.5" });

    await fireEvent.changeText(screen.getByLabelText(t("travel.qasrCalc.stayLabel")), "4x7d");
    expect(lastCallArgs(onChange)[0]).toEqual({
      ...EMPTY_QASR_ANSWERS,
      distance: "12.5",
      stayDays: "47",
    });
  });

  it("uses a decimal keypad for distance and a number pad for days", async () => {
    await renderWithTheme(<Harness onChange={jest.fn()} />);
    expect(screen.getByLabelText(t("travel.qasrCalc.distanceLabel")).props.keyboardType).toBe(
      "decimal-pad",
    );
    expect(screen.getByLabelText(t("travel.qasrCalc.stayLabel")).props.keyboardType).toBe(
      "number-pad",
    );
  });

  it("switches the unit and toggles the Hajj switch", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<Harness onChange={onChange} />);

    await fireEvent.press(screen.getByText(t("travel.qasrCalc.unitMi")));
    expect(lastCallArgs(onChange)[0]).toEqual({ ...EMPTY_QASR_ANSWERS, unit: "mi" });

    await fireEvent(screen.getByLabelText(t("travel.qasrCalc.hajjLabel")), "valueChange", true);
    expect(lastCallArgs(onChange)[0]).toEqual({ ...EMPTY_QASR_ANSWERS, unit: "mi", hajj: true });
  });

  it("shows the full-days hint when asked", async () => {
    await renderWithTheme(<Harness onChange={jest.fn()} fullDaysHint />);
    expect(screen.getByText(t("travel.qasrCalc.stayHintFullDays"))).toBeTruthy();
  });

  it("hides the full-days hint otherwise", async () => {
    await renderWithTheme(<Harness onChange={jest.fn()} />);
    expect(screen.queryByText(t("travel.qasrCalc.stayHintFullDays"))).toBeNull();
  });

  describe("on TV", () => {
    usePlatform({ OS: "android", isTV: true });

    it("adds step buttons beside each number input", async () => {
      const onChange = jest.fn();
      await renderWithTheme(<Harness onChange={onChange} />);
      const label = t("travel.qasrCalc.stayLabel");
      await fireEvent.press(screen.getByLabelText(t("common.increase", { label })));
      expect(lastCallArgs(onChange)[0].stayDays).toBe("1");
    });
  });
});

describe("QasrVerdict", () => {
  it("asks for a distance before computing anything", async () => {
    await renderWithTheme(<QasrVerdict answers={EMPTY_QASR_ANSWERS} />);
    expect(screen.getByText(t("travel.qasrCalc.enterTrip"))).toBeTruthy();
    expect(computeQasr).not.toHaveBeenCalled();
    expect(computeQasrAllSchools).not.toHaveBeenCalled();
  });

  describe("badge", () => {
    const badge = (school: string | null, custom: boolean) => {
      const a11y = school
        ? t("fiqh.badge.schoolA11y", { school: t(`fiqh.school.${school}`) })
        : t("fiqh.badge.allViewsA11y");
      return custom ? `${a11y}. ${t("fiqh.badge.customA11y")}` : a11y;
    };

    it.each([
      ["a custom distance", "hanafi", ["qasrDistanceKm"], true],
      ["a custom residency", "hanafi", ["residencyDays"], true],
      ["an unrelated custom value", "hanafi", ["nisabBasis"], false],
      ["custom keys but no school", null, ["qasrDistanceKm"], false],
    ])("flags the custom chip with %s", async (_label, school, customKeys, custom) => {
      mockMadhhab.resolved = { school, rules: null, customKeys };
      await renderWithTheme(<QasrVerdict answers={EMPTY_QASR_ANSWERS} />);
      expect(screen.getByLabelText(badge(school, custom))).toBeTruthy();
    });
  });

  describe("with a school", () => {
    const rules = { travel: {} };
    beforeEach(() => {
      mockMadhhab.resolved = { school: "hanafi", rules, customKeys: [] };
    });

    it("passes the parsed trip and school rules to computeQasr", async () => {
      jest.mocked(computeQasr).mockReturnValue(result());
      await renderWithTheme(<QasrVerdict answers={TRIP} />);
      expect(computeQasr).toHaveBeenCalledWith(
        { distance: 120, unit: "km", stayDays: 3, hajj: false },
        rules,
      );
    });

    it("explains a traveller verdict line by line", async () => {
      jest.mocked(computeQasr).mockReturnValue(
        result({
          traveller: "yes",
          qasrStatus: "wajib",
          residentOnArrival: false,
          jam: "allowed",
        }),
      );
      await renderWithTheme(<QasrVerdict answers={TRIP} />);

      for (const line of [
        t("travel.qasrCalc.travellerYes"),
        t("travel.qasrCalc.status.wajib"),
        t("travel.qasrCalc.notResident"),
        t("travel.qasrCalc.residencyRule.gte", { days: 15 }),
        t("travel.qasrCalc.jam.allowed"),
        t("travel.qasrCalc.rawatib.optional"),
      ]) {
        expect(screen.getByText(line)).toBeTruthy();
      }
    });

    it("notes residency and Hajj-only combining", async () => {
      jest.mocked(computeQasr).mockReturnValue(
        result({
          residentOnArrival: true,
          jam: "hajj_only",
          residencyRule: "gt",
          residencyDays: 4,
        }),
      );
      await renderWithTheme(<QasrVerdict answers={TRIP} />);
      expect(screen.getByText(t("travel.qasrCalc.resident"))).toBeTruthy();
      expect(screen.getByText(t("travel.qasrCalc.jam.hajjOnly"))).toBeTruthy();
      expect(screen.getByText(t("travel.qasrCalc.residencyRule.gt", { days: 4 }))).toBeTruthy();
      expect(screen.queryByText(t("travel.qasrCalc.jam.allowed"))).toBeNull();
    });

    it("omits the combining line when jam is not allowed", async () => {
      jest.mocked(computeQasr).mockReturnValue(result({ jam: "not_allowed" }));
      await renderWithTheme(<QasrVerdict answers={TRIP} />);
      expect(screen.queryByText(t("travel.qasrCalc.jam.allowed"))).toBeNull();
      expect(screen.queryByText(t("travel.qasrCalc.jam.hajjOnly"))).toBeNull();
    });

    it("shows only the below-distance headline for a non-traveller (km)", async () => {
      jest.mocked(computeQasr).mockReturnValue(result({ traveller: "no", thresholdKm: [77, 88] }));
      await renderWithTheme(<QasrVerdict answers={TRIP} />);
      const headline = t("travel.qasrCalc.travellerNo", {
        distance: 77,
        unit: t("travel.qasrCalc.unitKm"),
      });
      expect(screen.getByLabelText(headline)).toBeTruthy();
      expect(screen.queryByText(t("travel.qasrCalc.status.wajib"))).toBeNull();
    });

    it("shows the scholars-differ range in miles", async () => {
      jest
        .mocked(computeQasr)
        .mockReturnValue(result({ traveller: "differ", thresholdKm: [80.47, 96.56] }));
      await renderWithTheme(<QasrVerdict answers={{ ...TRIP, unit: "mi" }} />);
      expect(
        screen.getByText(
          t("travel.qasrCalc.travellerDiffer", {
            min: 50,
            max: 60,
            unit: t("travel.qasrCalc.unitMi"),
          }),
        ),
      ).toBeTruthy();
      expect(screen.getByText(t("travel.qasrCalc.status.wajib"))).toBeTruthy();
    });
  });

  it("lists every school's answer in all-views mode", async () => {
    jest.mocked(computeQasrAllSchools).mockReturnValue([
      {
        school: "hanafi",
        result: result({
          traveller: "yes",
          qasrStatus: "wajib",
          residentOnArrival: true,
          jam: "hajj_only",
        }),
      },
      {
        school: "shafii",
        result: result({ traveller: "differ", qasrStatus: "concession", jam: "allowed" }),
      },
      { school: "maliki", result: result({ traveller: "no" }) },
    ] as never);
    await renderWithTheme(<QasrVerdict answers={TRIP} />);

    expect(screen.getByText(t("travel.qasrCalc.allViewsHint"))).toBeTruthy();
    expect(computeQasrAllSchools).toHaveBeenCalledWith({
      distance: 120,
      unit: "km",
      stayDays: 3,
      hajj: false,
    });
    const hanafi = [
      t("travel.qasrCalc.row.traveller.yes"),
      t("travel.qasrCalc.row.status.wajib"),
      t("travel.qasrCalc.row.resident"),
      t("travel.qasrCalc.row.jam.hajj_only"),
    ];
    expect(screen.getByLabelText(`${t("fiqh.school.hanafi")}: ${hanafi.join(", ")}`)).toBeTruthy();
    const shafii = [
      t("travel.qasrCalc.row.traveller.differ"),
      t("travel.qasrCalc.row.status.concession"),
      t("travel.qasrCalc.row.notResident"),
      t("travel.qasrCalc.row.jam.allowed"),
    ];
    expect(screen.getByText(shafii.join(" · "))).toBeTruthy();
    expect(
      screen.getByLabelText(`${t("fiqh.school.maliki")}: ${t("travel.qasrCalc.row.traveller.no")}`),
    ).toBeTruthy();
  });
});

describe("QasrCalculatorCard", () => {
  it("shows the full-days hint in all-views mode and updates the verdict as you type", async () => {
    jest.mocked(computeQasrAllSchools).mockReturnValue([]);
    await renderWithTheme(<QasrCalculatorCard />);

    expect(screen.getByText(t("travel.qasrCalc.title"))).toBeTruthy();
    expect(screen.getByText(t("travel.qasrCalc.stayHintFullDays"))).toBeTruthy();
    expect(screen.getByText(t("travel.qasrCalc.enterTrip"))).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText(t("travel.qasrCalc.distanceLabel")), "90");
    expect(screen.queryByText(t("travel.qasrCalc.enterTrip"))).toBeNull();
    expect(screen.getByText(t("travel.qasrCalc.allViewsHint"))).toBeTruthy();
  });

  it.each([
    [true, true],
    [false, false],
  ])(
    "follows the school's residencyExcludesTravelDays=%s for the hint",
    async (excludes, shown) => {
      mockMadhhab.travelRules = { travel: { residencyExcludesTravelDays: excludes } };
      await renderWithTheme(<QasrCalculatorCard />);
      expect(screen.queryByText(t("travel.qasrCalc.stayHintFullDays")) != null).toBe(shown);
    },
  );
});
