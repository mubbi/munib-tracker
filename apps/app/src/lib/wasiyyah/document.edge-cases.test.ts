import type { MadhhabId, WasiyyahData } from "@munib-tracker/shared/types";

import { buildWasiyyahDocument, type WasiyyahDocumentContext } from "./document";
import { computeWasiyyah, emptyWasiyyahData } from "./wasiyyah";

/** Deterministic translators: the key (plus options) tagged with the language. */
const tag =
  (lang: string) =>
  (key: string, options?: Record<string, unknown>): string =>
    `${lang}:${key}${options ? ` ${JSON.stringify(options)}` : ""}`;

const SHAHADAH = {
  arabic: "ARABIC",
  transliteration: "TRANSLIT",
  translation: "TRANSLATION",
  reference: "REF",
};

function ctx(overrides: Partial<WasiyyahDocumentContext> = {}): WasiyyahDocumentContext {
  return {
    t: tag("en"),
    lang: "en",
    dir: "ltr",
    money: (n, c) => `${c}${n}`,
    formatDate: (d) => `D(${d})`,
    shahadah: SHAHADAH,
    ...overrides,
  };
}

function will(overrides: Partial<WasiyyahData> = {}): WasiyyahData {
  return {
    ...emptyWasiyyahData("2026-11-23", "USD"),
    testator: { name: "Aminah", date: "2026-11-23" },
    witnesses: ["Ali", "Umar"],
    ...overrides,
  };
}

function build(data: WasiyyahData, c = ctx(), school: MadhhabId | null = null) {
  return buildWasiyyahDocument(data, computeWasiyyah(data, school), c);
}

const section = (doc: ReturnType<typeof build>, headingKey: string) =>
  doc.sections.find((s) => s.heading.includes(headingKey));

describe("side-by-side English", () => {
  const fr = ctx({ t: tag("fr"), tEn: tag("en"), lang: "fr", dir: "ltr" });

  it("pairs every paragraph, heading and the title with its English copy", () => {
    const doc = build(will({ sideBySideEnglish: true }), fr);
    expect(doc.title).toBe("fr:wasiyyah.doc.title");
    expect(doc.titleEn).toBe("en:wasiyyah.doc.title");
    const testator = section(doc, "testatorHeading");
    expect(testator?.headingEn).toBe("en:wasiyyah.doc.testatorHeading");
    expect(testator?.paragraphs?.[1]).toEqual({
      text: "fr:wasiyyah.doc.shahadahIntro",
      en: "en:wasiyyah.doc.shahadahIntro",
    });
    // The dataset translation is printed when English runs alongside.
    expect(testator?.paragraphs?.map((p) => p.text)).toContain("TRANSLATION");
    expect(doc.disclaimer).toEqual({
      text: "fr:wasiyyah.disclaimer",
      en: "en:wasiyyah.disclaimer",
    });
  });

  it("pairs the Mirath school line with English", () => {
    const doc = build(
      will({
        sideBySideEnglish: true,
        mirathSnapshot: {
          id: "ms",
          createdAt: "2026-11-24T00:00:00.000Z",
          school: "hanafi",
          shares: [{ heir: "son", count: 1, fraction: "1/1" }],
        },
      }),
      fr,
    );
    const distribution = section(doc, "distributionHeading");
    expect(distribution?.paragraphs?.[1]).toEqual({
      text: 'fr:wasiyyah.doc.mirathSchool {"school":"fr:fiqh.school.hanafi"}',
      en: 'en:wasiyyah.doc.mirathSchool {"school":"en:fiqh.school.hanafi"}',
    });
  });

  it("a non-English document without side by side leaves the English translation out", () => {
    const doc = build(will(), fr);
    expect(doc.titleEn).toBeUndefined();
    const testator = section(doc, "testatorHeading");
    expect(testator?.headingEn).toBeUndefined();
    expect(testator?.paragraphs?.map((p) => p.text)).not.toContain("TRANSLATION");
    expect(testator?.paragraphs?.[1]).toEqual({ text: "fr:wasiyyah.doc.shahadahIntro" });
  });

  it("the Mirath school line has no English when side by side is off", () => {
    const doc = build(
      will({
        mirathSnapshot: {
          id: "ms",
          createdAt: "2026-11-24T00:00:00.000Z",
          school: null,
          shares: [{ heir: "son", count: 2, fraction: "1/2" }],
        },
      }),
      fr,
    );
    expect(section(doc, "distributionHeading")?.paragraphs?.[1]).toEqual({
      text: "fr:wasiyyah.doc.mirathSchoolUnknown",
    });
  });
});

describe("funeral wishes", () => {
  it("omits the section when nothing is chosen", () => {
    const doc = build(
      will({ funeral: { sunnahRites: false, muslimCemetery: false, avoidInnovations: false } }),
    );
    expect(section(doc, "funeralHeading")).toBeUndefined();
  });

  it("prints only the chosen wishes and the free-text note", () => {
    const doc = build(
      will({
        funeral: {
          sunnahRites: false,
          muslimCemetery: true,
          avoidInnovations: false,
          notes: "Bury me near my father",
        },
      }),
    );
    expect(section(doc, "funeralHeading")?.paragraphs).toEqual([
      { text: "en:wasiyyah.doc.funeralCemetery" },
      { text: "Bury me near my father" },
    ]);
  });
});

describe("debts section", () => {
  const debts: WasiyyahData["debts"] = [
    { id: "z", source: "zakat", label: "", amount: 50, currency: "USD", confirmed: true },
    { id: "q", source: "qaza_salah", label: "", count: 12, confirmed: true },
    { id: "m", source: "manual", label: "Shop", amount: 5, confirmed: true },
    { id: "v", source: "vow", label: "Fast three days", confirmed: true },
  ];

  it.each<[MadhhabId | null, string]>([
    ["shafii", "wasiyyah.doc.allahDebtsCapital"],
    ["hanafi", "wasiyyah.doc.allahDebtsThird"],
    [null, "wasiyyah.doc.allahDebtsStricter"],
  ])("school %s labels obligations to Allah with %s", (school, key) => {
    const doc = build(will({ debts }), ctx(), school);
    expect(section(doc, "debtsHeading")?.paragraphs).toEqual([
      { text: "en:wasiyyah.doc.debtsIntro" },
      { text: `en:${key}`, muted: true },
    ]);
  });

  it("renders the label, money, count and a dash for each line", () => {
    const doc = build(will({ debts }));
    expect(section(doc, "debtsHeading")?.table?.rows).toEqual([
      ["en:wasiyyah.debtSource.zakat", "USD50"],
      ["en:wasiyyah.debtSource.qaza_salah", 'en:wasiyyah.doc.countValue {"count":12}'],
      ["en:wasiyyah.debtSource.manual: Shop", "—"],
      ["en:wasiyyah.debtSource.vow: Fast three days", "—"],
    ]);
  });
});

describe("trusts section", () => {
  it("lists each owner with the item and amount, or a dash", () => {
    const doc = build(
      will({
        trusts: [
          {
            id: "a",
            counterparty: "Bilal",
            item: "Ring",
            amount: 20,
            currency: "USD",
            confirmed: true,
          },
          { id: "b", counterparty: "Hamza", item: "Book", confirmed: true },
          { id: "c", counterparty: "Sami", amount: 9, confirmed: true },
          { id: "d", counterparty: "Hidden", item: "Pen", confirmed: false },
        ],
      }),
    );
    const trusts = section(doc, "trustsHeading");
    expect(trusts?.paragraphs).toEqual([{ text: "en:wasiyyah.doc.trustsIntro" }]);
    expect(trusts?.table).toEqual({
      head: ["en:wasiyyah.doc.colOwner", "en:wasiyyah.doc.colItem"],
      rows: [
        ["Bilal", "Ring · USD20"],
        ["Hamza", "Book"],
        ["Sami", "—"],
      ],
    });
  });
});

describe("bequests section", () => {
  it("prints percent, amount and dash shares; heirs without a label keep the plain name", () => {
    const doc = build(
      will({
        bequests: [
          {
            id: "1",
            beneficiary: "Masjid",
            kind: "charity",
            percent: 10,
            purpose: "Roof",
            isHeir: false,
          },
          {
            id: "2",
            beneficiary: "School",
            kind: "charity",
            percent: 0,
            amount: 30,
            isHeir: false,
          },
          { id: "3", beneficiary: "Friend", kind: "person", isHeir: false },
        ],
      }),
    );
    const bequests = section(doc, "bequestsHeading");
    // No heir among the beneficiaries → no consent note.
    expect(bequests?.paragraphs).toEqual([{ text: "en:wasiyyah.doc.bequestsIntro" }]);
    expect(bequests?.table?.rows).toEqual([
      ["Masjid", 'en:wasiyyah.doc.percentValue {"percent":10}', "Roof"],
      ["School", "USD30", ""],
      ["Friend", "—", ""],
    ]);
  });

  it("an heir without a heir type, or without a label helper, prints the plain name", () => {
    const data = will({
      bequests: [
        {
          id: "1",
          beneficiary: "Zayd",
          kind: "person",
          amount: 5,
          isHeir: true,
          heirAcknowledged: true,
        },
        {
          id: "2",
          beneficiary: "Umar",
          kind: "person",
          amount: 5,
          isHeir: true,
          heirType: "son",
          heirAcknowledged: true,
        },
      ],
    });
    const rows = section(build(data), "bequestsHeading")?.table?.rows.map((r) => r[0]);
    expect(rows).toEqual(["Zayd", "Umar"]);
    const labelled = section(build(data, ctx({ heirLabel: (h) => `<${h}>` })), "bequestsHeading");
    expect(labelled?.table?.rows.map((r) => r[0])).toEqual(["Zayd", "Umar (<son>)"]);
    expect(labelled?.paragraphs?.[1]).toEqual({ text: "en:wasiyyah.doc.heirConsent", muted: true });
  });
});

describe("guardians and executor", () => {
  it("omits the section when neither is named", () => {
    expect(section(build(will()), "peopleHeading")).toBeUndefined();
  });

  it("prints guardians and the executor", () => {
    const doc = build(will({ guardians: ["Ali", "Hasan"], executor: "Umar" }));
    expect(section(doc, "peopleHeading")?.paragraphs).toEqual([
      { text: 'en:wasiyyah.doc.guardians {"names":"Ali, Hasan"}' },
      { text: 'en:wasiyyah.doc.executor {"name":"Umar"}' },
    ]);
  });

  it("prints guardians alone", () => {
    const doc = build(will({ guardians: ["Ali"] }));
    expect(section(doc, "peopleHeading")?.paragraphs).toHaveLength(1);
  });
});

describe("distribution and signatures", () => {
  it("uses raw heir ids without a label helper and marks counts above one", () => {
    const doc = build(
      will({
        mirathSnapshot: {
          id: "ms",
          createdAt: "2026-11-24T00:00:00.000Z",
          school: "maliki",
          shares: [
            { heir: "wife", count: 1, fraction: "1/8" },
            { heir: "daughter", count: 3, fraction: "7/8" },
          ],
        },
      }),
    );
    expect(section(doc, "distributionHeading")?.table?.rows).toEqual([
      ["wife", "1/8"],
      ["daughter × 3", "7/8"],
    ]);
  });

  it("leaves blank signature lines for unnamed witnesses", () => {
    const doc = build(will({ witnesses: ["", ""] }));
    expect(section(doc, "witnessesHeading")?.signatures).toEqual([
      'en:wasiyyah.doc.signTestator {"name":"Aminah"}',
      'en:wasiyyah.doc.signWitness {"name":"____________"}',
      'en:wasiyyah.doc.signWitness {"name":"____________"}',
    ]);
  });
});
