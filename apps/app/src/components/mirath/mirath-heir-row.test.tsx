import { calculateMirath, type MirathInput } from "@munib-tracker/shared/mirath";
import { fireEvent, screen } from "@testing-library/react-native";

import { defined } from "@/test-support/assert";
import { renderWithTheme } from "@/test-support/render";

import { MirathHeirRow } from "./mirath-heir-row";

function heirOf(heirs: MirathInput["heirs"], heir: string, gross?: number) {
  const result = calculateMirath({
    school: "hanafi",
    deceased: { gender: "male" },
    heirs,
    ...(gross != null && {
      estate: { gross, funeral: 0, debts: 0, bequests: 0, currency: "USD" },
    }),
  });
  return defined(
    result.heirs.find((h) => h.heir === heir),
    heir,
  );
}

describe("MirathHeirRow", () => {
  it("shows one heir's basis, fraction, percent and whole amount", async () => {
    await renderWithTheme(
      <MirathHeirRow heir={heirOf({ son: 1 }, "son", 100)} currency="USD" highlight={false} />,
    );
    expect(screen.getByText("Residuary")).toBeTruthy();
    expect(screen.getByLabelText("Share 1")).toBeTruthy();
    expect(screen.getByText("100%")).toBeTruthy();
    expect(screen.getByText("$100")).toBeTruthy();
  });

  it("shows the per-head share and an even per-head amount for a group", async () => {
    await renderWithTheme(
      <MirathHeirRow heir={heirOf({ son: 2 }, "son", 100)} currency="USD" highlight />,
    );
    expect(screen.getByText("1/2 each")).toBeTruthy();
    expect(screen.getByText("$100 ($50 each)")).toBeTruthy();
  });

  it("shows an excluded heir with no share, bar or amount", async () => {
    await renderWithTheme(
      <MirathHeirRow
        heir={heirOf({ son: 1, full_brother: 1 }, "full_brother", 100)}
        currency="USD"
        highlight={false}
      />,
    );
    expect(screen.getByText("No share")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText(/%$/)).toBeNull();
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it("omits the amount in fractions-only mode", async () => {
    await renderWithTheme(<MirathHeirRow heir={heirOf({ son: 1 }, "son")} highlight={false} />);
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it("toggles the Why? explanation", async () => {
    await renderWithTheme(<MirathHeirRow heir={heirOf({ son: 1 }, "son")} highlight={false} />);
    const toggle = screen.getByLabelText("Why Son gets this share");
    expect(screen.queryByText(/^• /)).toBeNull();
    await fireEvent.press(toggle);
    expect(screen.getByText("Hide")).toBeTruthy();
    expect(screen.getAllByText(/^• /).length).toBeGreaterThan(0);
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ expanded: true }));
    await fireEvent.press(toggle);
    expect(screen.getByText("Why?")).toBeTruthy();
    expect(screen.queryByText(/^• /)).toBeNull();
  });
});
