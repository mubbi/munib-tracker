import { calculateMirath, type MirathInput } from "@munib-tracker/shared/mirath";
import { screen } from "@testing-library/react-native";

import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { MirathResultView } from "./mirath-results";

const male = (heirs: MirathInput["heirs"], estate: MirathInput["estate"]): MirathInput => ({
  school: "hanafi",
  deceased: { gender: "male" },
  heirs,
  estate,
});
const usd = (gross: number, debts = 0) => ({
  gross,
  funeral: 0,
  debts,
  bequests: 0,
  currency: "USD",
});

describe("MirathResultView", () => {
  it("explains debts above the estate instead of showing every heir 0", async () => {
    const result = calculateMirath(male({ son: 2 }, usd(100, 150)));
    await renderWithTheme(<MirathResultView result={result} school="hanafi" currency="USD" />);
    expect(screen.getByText(/more than the estate/i)).toBeTruthy();
    expect(screen.queryByText(/each\)/)).toBeNull();
  });

  it("shows a per-head range when the cents don't divide evenly", async () => {
    // Four wives share ⅛ of 100 = 12.50 → 3.12–3.13 each (not 4 × 3.12).
    const result = calculateMirath(male({ wife: 4, son: 1 }, usd(100)));
    await renderWithTheme(<MirathResultView result={result} school="hanafi" currency="USD" />);
    expect(screen.getByText(/3\.12.*3\.13 each/)).toBeTruthy();
    expect(screen.queryByText(/more than the estate/i)).toBeNull();
  });

  it("shows the residuary base (3 sons → base 3) with no corrected line", async () => {
    const result = calculateMirath(male({ son: 3 }, undefined));
    await renderWithTheme(<MirathResultView result={result} school="hanafi" />);
    expect(screen.getByText("Base 3")).toBeTruthy();
    expect(screen.queryByText(/Corrected base/)).toBeNull();
  });
});

describe("MirathResultView (outcomes, callouts and rows)", () => {
  const onPlatform = usePlatformSwitch();
  const run = (input: Partial<MirathInput> & Pick<MirathInput, "heirs">) =>
    calculateMirath({ school: "hanafi", deceased: { gender: "male" }, ...input });

  it("sends the estate to distant kindred when no listed heir is present", async () => {
    await renderWithTheme(<MirathResultView result={run({ heirs: {} })} school="hanafi" />);
    expect(screen.getByText(/None of the listed heirs is present/)).toBeTruthy();
    expect(screen.queryByText(/^Base /)).toBeNull();
  });

  it("warns on the disputed Shibh al-Malikiyyah case and shows the result's own school", async () => {
    const result = run({
      school: "maliki",
      deceased: { gender: "female" },
      heirs: {
        husband: 1,
        mother: 1,
        paternal_grandfather: 1,
        maternal_brother: 2,
        full_brother: 1,
      },
    });
    expect(result.specialCases).toContain("shibh_malikiyyah");
    await renderWithTheme(<MirathResultView result={result} school={null} />);
    expect(screen.getByText(/Shibh al-Malikiyyah: Maliki scholars differ/)).toBeTruthy();
    expect(screen.getByText("Shares — Maliki")).toBeTruthy();
  });

  it("explains radd when the surplus returns to the heirs", async () => {
    await renderWithTheme(
      <MirathResultView result={run({ heirs: { daughter: 1 } })} school="hanafi" />,
    );
    expect(screen.getByText("The surplus was returned to the heirs (radd).")).toBeTruthy();
  });

  it("notes bequests capped at one third with the distributable amount", async () => {
    const result = run({ heirs: { son: 1 }, estate: { ...usd(900), bequests: 600 } });
    await renderWithTheme(<MirathResultView result={result} school="hanafi" currency="USD" />);
    expect(screen.getByText(/Bequests were capped at one third: \$300/)).toBeTruthy();
    expect(screen.getByText(/Shared among the heirs: \$600/)).toBeTruthy();
  });

  it("names the unallocated part with its amount when amounts are shown", async () => {
    const result = run({ school: "maliki", heirs: { wife: 1 }, estate: usd(100) });
    expect(result.unallocated).toBeDefined();
    await renderWithTheme(<MirathResultView result={result} school="maliki" currency="USD" />);
    expect(screen.getByText(/^3\/4 .*\$75/)).toBeTruthy();
  });

  it("leaves the unallocated amount out in fractions-only mode", async () => {
    const result = run({ school: "maliki", heirs: { wife: 1 } });
    await renderWithTheme(<MirathResultView result={result} school="maliki" />);
    expect(screen.getByText(/^3\/4 /)).toBeTruthy();
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it("lists excluded heirs under No share and hints at highlighted heirs", async () => {
    const result = run({ heirs: { son: 1, full_brother: 1 } });
    await renderWithTheme(
      <MirathResultView result={result} school="hanafi" highlight={["full_brother"]} />,
    );
    expect(
      screen.getByText("Highlighted heirs receive a different share in another school."),
    ).toBeTruthy();
    expect(screen.getAllByText("No share").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("makes the results heading programmatically focusable on web", async () => {
    onPlatform({ OS: "web" });
    await renderWithTheme(<MirathResultView result={run({ heirs: { son: 1 } })} school="hanafi" />);
    expect(screen.container.queryAll((node) => node.props.tabIndex === -1)).toHaveLength(1);
  });
});
