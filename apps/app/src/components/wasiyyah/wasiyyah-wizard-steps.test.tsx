import type {
  WasiyyahBequest,
  WasiyyahData,
  WasiyyahDebtLine,
  WasiyyahTrustLine,
} from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { CurrencyField } from "@/components/money/currency-field";
import { AmountInput } from "@/components/records/amount-input";
import { DayInput } from "@/components/records/day-input";
import { WasiyyahBequestCard } from "@/components/wasiyyah/wasiyyah-bequest-card";
import { WasiyyahIssues } from "@/components/wasiyyah/wasiyyah-issues";
import {
  BequestsStep,
  DebtsStep,
  DistributionStep,
  FuneralStep,
  PeopleStep,
  splitNames,
  TestatorStep,
  TrustsStep,
  WitnessesStep,
} from "@/components/wasiyyah/wasiyyah-wizard-steps";
import { useRecordFormat } from "@/hooks/use-record-format";
import i18n from "@/i18n";
import { emptyWasiyyahData, type WasiyyahComputation } from "@/lib/wasiyyah/wasiyyah";
import { lastCallArgs, lastProps } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/fiqh/madhhab-note", () => ({
  MadhhabNote: ({ id }: { id: string }) => {
    const { Text } = require("react-native");
    return <Text>{`madhhab-note:${id}`}</Text>;
  },
}));
jest.mock("@/components/records/day-input", () => ({ DayInput: jest.fn(() => null) }));
jest.mock("@/components/records/amount-input", () => ({ AmountInput: jest.fn(() => null) }));
jest.mock("@/components/money/currency-field", () => ({ CurrencyField: jest.fn(() => null) }));
jest.mock("@/components/wasiyyah/wasiyyah-issues", () => ({ WasiyyahIssues: jest.fn(() => null) }));
jest.mock("@/components/wasiyyah/wasiyyah-bequest-card", () => ({
  WasiyyahBequestCard: jest.fn(({ bequest }: { bequest: WasiyyahBequest }) => {
    const { Text } = require("react-native");
    return <Text>{`bequest:${bequest.id}`}</Text>;
  }),
}));

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);
const SHAHADAH = { arabic: "أشهد", transliteration: "Ashhadu", reference: "Ref 1" };

function buildData(overrides: Partial<WasiyyahData> = {}): WasiyyahData {
  return {
    ...emptyWasiyyahData("2026-11-23", "USD"),
    testator: { name: "Aminah", date: "2026-11-23" },
    ...overrides,
  };
}

function buildComputation(overrides: Partial<WasiyyahComputation> = {}): WasiyyahComputation {
  return {
    estate: null,
    funeral: 0,
    debtsToPeople: 0,
    debtsToAllah: 0,
    excludedLines: 0,
    school: null,
    applied: "stricter",
    limitView: null,
    percentTotal: 0,
    amountTotal: 0,
    errors: [],
    warnings: [],
    ...overrides,
  };
}

const switchFor = (label: string) => screen.getByRole("switch", { name: label });

beforeEach(() => {
  resetExpoRouterMock();
  jest.clearAllMocks();
});

describe("splitNames", () => {
  it("splits on Latin and Arabic commas and drops blanks", () => {
    expect(splitNames(" Ali, Umar ،Zayd ,, ")).toEqual(["Ali", "Umar", "Zayd"]);
  });
});

describe("TestatorStep", () => {
  it("edits the name and date and shows the shahadah", async () => {
    const update = jest.fn();
    await renderWithTheme(<TestatorStep data={buildData()} update={update} shahadah={SHAHADAH} />);

    expect(screen.getByText(SHAHADAH.arabic)).toBeTruthy();
    expect(screen.getByText(SHAHADAH.reference)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(t("wasiyyah.testator.name")), "Maryam");
    expect(update).toHaveBeenLastCalledWith({
      testator: { name: "Maryam", date: "2026-11-23" },
    });

    const day = lastProps(DayInput);
    expect(day.error).toBeUndefined();
    day.onChangeText("2026-12-01");
    expect(update).toHaveBeenLastCalledWith({
      testator: { name: "Aminah", date: "2026-12-01" },
    });
  });

  it("keeps an unreadable saved date visible next to the error", async () => {
    await renderWithTheme(
      <TestatorStep
        data={buildData({ testator: { name: "Aminah", date: " 2026-13-40 " } })}
        update={jest.fn()}
        shahadah={SHAHADAH}
      />,
    );

    expect(lastProps(DayInput).error).toBe(`${t("common.dateInput.invalid")} (2026-13-40)`);
  });

  it("shows no error for an empty date", async () => {
    await renderWithTheme(
      <TestatorStep
        data={buildData({ testator: { name: "Aminah", date: "  " } })}
        update={jest.fn()}
        shahadah={SHAHADAH}
      />,
    );

    expect(lastProps(DayInput).error).toBeUndefined();
  });
});

describe("FuneralStep", () => {
  it("toggles each wish, edits the notes and links the janazah guide", async () => {
    const update = jest.fn();
    const data = buildData();
    await renderWithTheme(<FuneralStep data={data} update={update} />);

    await fireEvent.press(switchFor(t("wasiyyah.funeral.muslimCemetery")));
    expect(update).toHaveBeenLastCalledWith({
      funeral: { ...data.funeral, muslimCemetery: !data.funeral.muslimCemetery },
    });

    const notes = screen.getByLabelText(t("wasiyyah.funeral.notes"));
    expect(notes.props.value).toBe("");
    await fireEvent.changeText(notes, "Simple");
    expect(update).toHaveBeenLastCalledWith({ funeral: { ...data.funeral, notes: "Simple" } });

    await fireEvent.press(screen.getByText(t("wasiyyah.funeral.guideLink")));
    expect(mockRouter.push).toHaveBeenCalledWith("/janazah");
  });

  it("shows saved notes", async () => {
    const data = buildData();
    await renderWithTheme(
      <FuneralStep
        data={{ ...data, funeral: { ...data.funeral, notes: "Quiet" } }}
        update={jest.fn()}
      />,
    );

    expect(screen.getByLabelText(t("wasiyyah.funeral.notes")).props.value).toBe("Quiet");
  });
});

describe("DebtsStep", () => {
  const line = (overrides: Partial<WasiyyahDebtLine>): WasiyyahDebtLine => ({
    id: "d",
    source: "debt",
    label: "",
    confirmed: false,
    ...overrides,
  });

  it("says when there is nothing to import, and links the record", async () => {
    const onReimport = jest.fn();
    await renderWithTheme(
      <DebtsStep data={buildData()} onUpdateLine={jest.fn()} onReimport={onReimport} />,
    );

    expect(screen.getByText(t("wasiyyah.debts.none"))).toBeTruthy();
    expect(screen.getByText("madhhab-note:wasiyyah.debtsToAllah")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: t("wasiyyah.debts.reimport") }));
    expect(onReimport).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText(t("wasiyyah.debts.openRecord")));
    expect(mockRouter.push).toHaveBeenCalledWith("/debts");
  });

  it("labels each line by source, text and amount or count, and confirms it", async () => {
    const { result } = await renderHookWithTheme(() => useRecordFormat());
    const money = result.current.money(250, "USD");
    const onUpdateLine = jest.fn();
    const data = buildData({
      debts: [
        line({ id: "a", label: "Bilal", amount: 250, currency: "USD" }),
        line({ id: "b", source: "qaza_salah", count: 12 }),
        line({ id: "c", source: "vow", label: "Fast three days" }),
        line({ id: "d", source: "zakat", amount: 40 }),
      ],
    });
    await renderWithTheme(
      <DebtsStep data={data} onUpdateLine={onUpdateLine} onReimport={jest.fn()} />,
    );

    expect(switchFor(`${t("wasiyyah.debtSource.debt")}: Bilal — ${money}`)).toBeTruthy();
    expect(switchFor(`${t("wasiyyah.debtSource.qaza_salah")} — 12`)).toBeTruthy();
    expect(switchFor(`${t("wasiyyah.debtSource.vow")}: Fast three days`)).toBeTruthy();
    // An amount without a currency can't be formatted, so only the kind shows.
    await fireEvent.press(switchFor(t("wasiyyah.debtSource.zakat")));
    expect(onUpdateLine).toHaveBeenCalledWith("d", { confirmed: true });
  });
});

describe("TrustsStep", () => {
  const trust = (overrides: Partial<WasiyyahTrustLine>): WasiyyahTrustLine => ({
    id: "t",
    counterparty: "Bilal",
    confirmed: false,
    ...overrides,
  });

  it("says when there are no trusts", async () => {
    await renderWithTheme(<TrustsStep data={buildData()} update={jest.fn()} />);

    expect(screen.getByText(t("wasiyyah.trusts.none"))).toBeTruthy();
  });

  it("lists trusts and confirms only the toggled one", async () => {
    const update = jest.fn();
    const trusts = [trust({ id: "a", item: "Laptop" }), trust({ id: "b", counterparty: "Umar" })];
    await renderWithTheme(<TrustsStep data={buildData({ trusts })} update={update} />);

    expect(screen.getByText(t("wasiyyah.trusts.hint"))).toBeTruthy();
    expect(switchFor("Bilal — Laptop")).toBeTruthy();
    await fireEvent.press(switchFor("Umar"));
    expect(update).toHaveBeenCalledWith({
      trusts: [trusts[0], { ...trusts[1], confirmed: true }],
    });
  });
});

describe("BequestsStep", () => {
  const bequest: WasiyyahBequest = {
    id: "b1",
    beneficiary: "Masjid",
    kind: "charity",
    isHeir: false,
    amount: 100,
  };

  async function renderBequests(computation = buildComputation(), bequests = [bequest]) {
    const update = jest.fn();
    const onUpdateBequest = jest.fn();
    const onPickHeir = jest.fn();
    const data = buildData({ bequests });
    await renderWithTheme(
      <BequestsStep
        data={data}
        update={update}
        computation={computation}
        onUpdateBequest={onUpdateBequest}
        onPickHeir={onPickHeir}
      />,
    );
    return { update, onUpdateBequest, onPickHeir, data };
  }

  it("edits the currency, estate and funeral cost", async () => {
    const { update } = await renderBequests();

    lastProps(CurrencyField).onChange("EUR");
    expect(update).toHaveBeenLastCalledWith({ currency: "EUR" });
    const [estate, funeral] = jest.mocked(AmountInput).mock.calls.map(([props]) => props);
    expect(estate?.label).toBe(t("wasiyyah.bequests.estate"));
    estate?.onChange(9000);
    expect(update).toHaveBeenLastCalledWith({ estimatedEstate: 9000 });
    funeral?.onChange(500);
    expect(update).toHaveBeenLastCalledWith({ funeralCost: 500 });
    expect(screen.getByText("madhhab-note:wasiyyah.noHeirs")).toBeTruthy();
    expect(lastProps(WasiyyahIssues).only).toContain("over_third");
  });

  it("wires each bequest card to edit, remove and pick an heir", async () => {
    const other = { ...bequest, id: "b2", beneficiary: "School" };
    const { update, onUpdateBequest, onPickHeir } = await renderBequests(undefined, [
      bequest,
      other,
    ]);

    expect(screen.getByText("bequest:b2")).toBeTruthy();
    const card = jest
      .mocked(WasiyyahBequestCard)
      .mock.calls.map(([props]) => props)
      .find((props) => props.bequest.id === "b1");
    card?.onChange({ amount: 50 });
    expect(onUpdateBequest).toHaveBeenCalledWith("b1", { amount: 50 });
    card?.onPickHeir();
    expect(onPickHeir).toHaveBeenCalledWith("b1");
    card?.onRemove();
    expect(update).toHaveBeenLastCalledWith({ bequests: [other] });
  });

  it("adds an empty charity bequest", async () => {
    const { update } = await renderBequests();

    await fireEvent.press(screen.getByRole("button", { name: t("wasiyyah.bequests.add") }));

    const [{ bequests }] = lastCallArgs(update) as [{ bequests: WasiyyahBequest[] }];
    expect(bequests).toHaveLength(2);
    expect(bequests[1]).toMatchObject({ beneficiary: "", kind: "charity", isHeir: false });
    expect(bequests[1]?.id).toEqual(expect.any(String));
  });

  it("shows the one-third limit, noting when the stricter view applies", async () => {
    const limitView = {
      view: "third" as const,
      netAfterDebts: 900,
      limit: 300,
      used: 100,
      room: 200,
    };
    const { result } = await renderHookWithTheme(() => useRecordFormat());
    const money = (n: number) => result.current.money(n, "USD");
    await renderBequests(buildComputation({ limitView, applied: "stricter" }));

    expect(
      screen.getByText(
        t("wasiyyah.bequests.limit", { net: money(900), limit: money(300), used: money(100) }),
      ),
    ).toBeTruthy();
    expect(screen.getByText(t("wasiyyah.bequests.stricterApplied"))).toBeTruthy();
  });

  it("omits the stricter-view note when a school is chosen", async () => {
    const limitView = {
      view: "capital" as const,
      netAfterDebts: 900,
      limit: 300,
      used: 0,
      room: 300,
    };
    await renderBequests(buildComputation({ limitView, applied: "capital", school: "hanafi" }));

    expect(screen.queryByText(t("wasiyyah.bequests.stricterApplied"))).toBeNull();
  });

  it("shows no limit without an estate", async () => {
    await renderBequests();

    expect(screen.queryByText(t("wasiyyah.bequests.stricterApplied"))).toBeNull();
    expect(screen.queryByText(/One-third/)).toBeNull();
  });
});

describe("PeopleStep", () => {
  it("keeps the guardians text as typed while storing clean names", async () => {
    const update = jest.fn();
    const onGuardiansText = jest.fn();
    await renderWithTheme(
      <PeopleStep
        data={buildData()}
        update={update}
        guardiansText=""
        onGuardiansText={onGuardiansText}
      />,
    );

    await fireEvent.changeText(screen.getByLabelText(t("wasiyyah.people.guardians")), "Ali, ");
    expect(onGuardiansText).toHaveBeenCalledWith("Ali, ");
    expect(update).toHaveBeenLastCalledWith({ guardians: ["Ali"] });

    const executor = screen.getByLabelText(t("wasiyyah.people.executor"));
    expect(executor.props.value).toBe("");
    await fireEvent.changeText(executor, "Umar");
    expect(update).toHaveBeenLastCalledWith({ executor: "Umar" });
  });

  it("shows a saved executor", async () => {
    await renderWithTheme(
      <PeopleStep
        data={buildData({ executor: "Umar" })}
        update={jest.fn()}
        guardiansText=""
        onGuardiansText={jest.fn()}
      />,
    );

    expect(screen.getByLabelText(t("wasiyyah.people.executor")).props.value).toBe("Umar");
  });
});

describe("DistributionStep", () => {
  it("offers to calculate shares when none are attached", async () => {
    await renderWithTheme(<DistributionStep data={buildData()} update={jest.fn()} />);

    expect(screen.getByText(t("wasiyyah.distribution.mirathLater"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("mirath.wasiyyah.remove") })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: t("mirath.wasiyyah.calculate") }));
    expect(mockRouter.push).toHaveBeenCalledWith("/mirath?from=wasiyyah");
  });

  it("recalculates or removes attached shares", async () => {
    const update = jest.fn();
    const mirathSnapshot = {
      id: "m1",
      createdAt: "2026-11-23T10:00:00.000Z",
      school: null,
      shares: [],
    };
    await renderWithTheme(
      <DistributionStep data={buildData({ mirathSnapshot })} update={update} />,
    );

    expect(screen.getByText(t("wasiyyah.doc.mirathIllustrative"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: t("mirath.wasiyyah.recalculate") }));
    expect(mockRouter.push).toHaveBeenCalledWith("/mirath?from=wasiyyah");
    await fireEvent.press(screen.getByRole("button", { name: t("mirath.wasiyyah.remove") }));
    expect(update).toHaveBeenCalledWith({ mirathSnapshot: undefined });
  });
});

describe("WitnessesStep", () => {
  it("edits each witness without touching the other", async () => {
    const update = jest.fn();
    await renderWithTheme(
      <WitnessesStep data={buildData({ witnesses: ["Ali", "Umar"] })} update={update} />,
    );

    await fireEvent.changeText(screen.getByLabelText(t("wasiyyah.witnesses.first")), "Zayd");
    expect(update).toHaveBeenLastCalledWith({ witnesses: ["Zayd", "Umar"] });
    await fireEvent.changeText(screen.getByLabelText(t("wasiyyah.witnesses.second")), "Bilal");
    expect(update).toHaveBeenLastCalledWith({ witnesses: ["Ali", "Bilal"] });
  });
});
