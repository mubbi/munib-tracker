import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { ZakatCalculatorRepository } from "@/db/repositories/zakat-calculator-repository";

describe("ZakatCalculatorRepository", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it("round-trips a full calculator draft", async () => {
    await ZakatCalculatorRepository.set({
      currencyCode: "pkr",
      numberFormat: "dot_comma",
      values: { cash: "1.250.000", gold: "50.000", investmentPlots: "2.000.000" },
      nisab: "",
      nisabManual: false,
      goldWeight: "10",
      goldUnit: "tola",
      goldKarat: 22,
      goldPrice: "35.000,5",
      silverWeight: "",
      silverUnit: "g",
      silverPurity: 999,
      silverPrice: "1.200",
      nisabGoldPrice: "35.000,5",
      nisabSilverPrice: "1.200",
      pricesManual: true,
      sheepCount: "40",
      cattleCount: "",
      camelCount: "",
      sheepValue: "25.000",
      cattleValue: "",
      camelValue: "",
      harvestValue: "100.000",
      irrigation: "natural",
    });

    const draft = await ZakatCalculatorRepository.get();
    expect(draft).toMatchObject({
      currencyCode: "PKR",
      numberFormat: "dot_comma",
      values: { cash: "1.250.000", gold: "50.000", investmentPlots: "2.000.000" },
      goldWeight: "10",
      goldUnit: "tola",
      goldKarat: 22,
      pricesManual: true,
      sheepCount: "40",
      harvestValue: "100.000",
      irrigation: "natural",
    });
    expect(draft?.updatedAt).toBeTruthy();
  });

  it("defaults numberFormat for legacy drafts", async () => {
    await AsyncStorage.setItem(
      DB_KEYS.zakatCalculator,
      JSON.stringify({
        currencyCode: "USD",
        values: { cash: "1,000" },
        nisab: "",
        nisabManual: false,
        goldGrams: "12.5",
        silverGrams: "100",
        goldPrice: "80",
        silverPrice: "1",
        nisabGoldPrice: "80",
        nisabSilverPrice: "1",
        pricesManual: false,
        updatedAt: new Date().toISOString(),
      }),
    );
    const draft = await ZakatCalculatorRepository.get();
    expect(draft?.numberFormat).toBe("comma_dot");
    expect(draft?.goldWeight).toBe("12.5");
    expect(draft?.silverWeight).toBe("100");
  });

  it("migrates a legacy currency-only key", async () => {
    await AsyncStorage.setItem(DB_KEYS.zakatCurrency, "SAR");
    const draft = await ZakatCalculatorRepository.get();
    expect(draft?.currencyCode).toBe("SAR");
    expect(draft?.numberFormat).toBe("comma_dot");
    expect(draft?.values).toEqual({});
  });

  it("rejects unknown currency codes on write", async () => {
    await ZakatCalculatorRepository.set({
      currencyCode: "ZZZ",
      numberFormat: "comma_dot",
      values: {},
      nisab: "",
      nisabManual: false,
      goldWeight: "",
      goldUnit: "g",
      goldKarat: 24,
      goldPrice: "",
      silverWeight: "",
      silverUnit: "g",
      silverPurity: 999,
      silverPrice: "",
      nisabGoldPrice: "",
      nisabSilverPrice: "",
      pricesManual: false,
      sheepCount: "",
      cattleCount: "",
      camelCount: "",
      sheepValue: "",
      cattleValue: "",
      camelValue: "",
      harvestValue: "",
      irrigation: "natural",
    });
    expect(await ZakatCalculatorRepository.get()).toBeNull();
  });

  async function stored(raw: Record<string, unknown>) {
    await AsyncStorage.setItem(DB_KEYS.zakatCalculator, JSON.stringify(raw));
    return ZakatCalculatorRepository.get();
  }

  it("repairs malformed fields instead of trusting them", async () => {
    const draft = await stored({
      currencyCode: " usd ",
      numberFormat: "bogus",
      values: { cash: "100", bad: 5, nested: { x: 1 } },
      nisabManual: "yes",
      pricesManual: 1,
      goldUnit: "stone",
      goldKarat: "18",
      silverUnit: "oz",
      silverPurity: 750,
      irrigation: "irrigated",
    });
    expect(draft).toMatchObject({
      currencyCode: "USD",
      numberFormat: "comma_dot",
      values: { cash: "100" },
      nisabManual: false,
      pricesManual: false,
      goldUnit: "g",
      goldKarat: 18,
      silverUnit: "oz",
      silverPurity: 999,
      irrigation: "irrigated",
      nisab: "",
    });
    expect(typeof draft?.updatedAt).toBe("string");
  });

  it.each([
    [925, 925],
    ["900", 900],
    [800, 800],
  ])("keeps silver purity %p", async (raw, expected) => {
    const draft = await stored({ currencyCode: "USD", silverPurity: raw });
    expect(draft?.silverPurity).toBe(expected);
  });

  it("drops values that are not an object", async () => {
    const draft = await stored({ currencyCode: "USD", values: ["1", "2"] });
    expect(draft?.values).toEqual({});
  });

  it("falls back to the legacy currency when the stored draft has an unknown currency", async () => {
    await AsyncStorage.setItem(DB_KEYS.zakatCurrency, " gbp ");
    const draft = await stored({ currencyCode: "ZZZ" });
    expect(draft?.currencyCode).toBe("GBP");
  });

  it("returns null without a usable draft or legacy currency", async () => {
    expect(await ZakatCalculatorRepository.get()).toBeNull();
    await AsyncStorage.setItem(DB_KEYS.zakatCurrency, "ZZZ");
    expect(await ZakatCalculatorRepository.get()).toBeNull();
    await AsyncStorage.setItem(DB_KEYS.zakatCalculator, JSON.stringify("not a draft"));
    expect(await ZakatCalculatorRepository.get()).toBeNull();
  });

  it("ignores a failing legacy read", async () => {
    // The draft read finds nothing; the legacy currency read then fails.
    jest
      .spyOn(AsyncStorage, "getItem")
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("storage unavailable"));
    expect(await ZakatCalculatorRepository.get()).toBeNull();
  });

  it("keeps working when the draft cannot be written", async () => {
    await AsyncStorage.setItem(DB_KEYS.zakatCurrency, "SAR");
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("quota"));
    await expect(
      ZakatCalculatorRepository.set({
        currencyCode: "USD",
        numberFormat: "comma_dot",
        values: {},
        nisab: "",
        nisabManual: false,
        goldWeight: "",
        goldUnit: "g",
        goldKarat: 24,
        goldPrice: "",
        silverWeight: "",
        silverUnit: "g",
        silverPurity: 999,
        silverPrice: "",
        nisabGoldPrice: "",
        nisabSilverPrice: "",
        pricesManual: false,
        sheepCount: "",
        cattleCount: "",
        camelCount: "",
        sheepValue: "",
        cattleValue: "",
        camelValue: "",
        harvestValue: "",
        irrigation: "natural",
      }),
    ).resolves.toBeUndefined();
    // Nothing was written, so the legacy currency is still the source.
    expect((await ZakatCalculatorRepository.get())?.currencyCode).toBe("SAR");
  });

  it("clears the draft and the legacy currency", async () => {
    await AsyncStorage.setItem(DB_KEYS.zakatCurrency, "SAR");
    await stored({ currencyCode: "USD" });
    await ZakatCalculatorRepository.clear();
    expect(await AsyncStorage.getItem(DB_KEYS.zakatCalculator)).toBeNull();
    expect(await AsyncStorage.getItem(DB_KEYS.zakatCurrency)).toBeNull();
    expect(await ZakatCalculatorRepository.get()).toBeNull();
  });
});
