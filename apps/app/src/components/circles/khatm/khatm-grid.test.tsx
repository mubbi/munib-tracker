import { fireEvent, screen } from "@testing-library/react-native";

import { KhatmGrid, KhatmLegend } from "@/components/circles/khatm/khatm-grid";
import type { KhatmPart } from "@/lib/circles/api";
import { makeCircleMember, makeKhatmPart } from "@/test-support/circles";
import { parentOf } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

const members = [
  makeCircleMember({ memberId: "me", isMe: true, displayName: "Me" }),
  makeCircleMember({ memberId: "ali", displayName: "Ali Khan" }),
];

async function renderGrid(parts: KhatmPart[], onPressPart?: (part: KhatmPart) => void) {
  await renderWithTheme(
    <KhatmGrid
      unit="juz"
      parts={parts}
      members={members}
      myMemberId="me"
      onPressPart={onPressPart}
    />,
  );
}

/** The drawn cell around a part number. */
function cellStyle(partNo: number) {
  return flattenStyle(parentOf(screen.getByText(String(partNo))).props.style);
}

describe("KhatmGrid (read-only)", () => {
  it("renders labelled, non-pressable cells without a handler", async () => {
    await renderGrid([makeKhatmPart(1), makeKhatmPart(2, { status: "done" })]);
    expect(screen.getByLabelText("Juz 1, Open")).toBeTruthy();
    expect(screen.getByLabelText("Juz 2, Done")).toBeTruthy();
    expect(screen.queryByTestId("khatm-part-1")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("draws an open part dashed with no initials", async () => {
    await renderGrid([makeKhatmPart(1)]);
    expect(cellStyle(1)).toMatchObject({ borderStyle: "dashed", borderWidth: 1 });
    expect(screen.getByText(" ")).toBeTruthy();
  });

  it("marks my claimed part with 'You' and a thicker border", async () => {
    await renderGrid([makeKhatmPart(3, { status: "assigned", assigneeMemberId: "me" })]);
    expect(screen.getByLabelText("Juz 3, Claimed, You")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(cellStyle(3)).toMatchObject({ borderStyle: "solid", borderWidth: 2 });
  });

  it("shows a former member's part without initials and flags an idle part", async () => {
    await renderGrid([
      makeKhatmPart(4, { status: "reading", assigneeMemberId: "gone", stale: true }),
    ]);
    expect(screen.getByLabelText("Juz 4, Reading, Former member, idle for a while")).toBeTruthy();
    expect(screen.getByText(" ")).toBeTruthy();
    expect(cellStyle(4)).toMatchObject({ borderWidth: 1 });
  });

  it("shows ✓ (not initials) on a done part even when it was mine", async () => {
    await renderGrid([makeKhatmPart(5, { status: "done", assigneeMemberId: "me" })]);
    expect(screen.getByText("✓")).toBeTruthy();
    expect(screen.queryByText("You")).toBeNull();
    expect(cellStyle(5)).toMatchObject({ borderWidth: 2 });
  });

  it("uses distinct backgrounds per status", async () => {
    await renderGrid([
      makeKhatmPart(1),
      makeKhatmPart(2, { status: "assigned", assigneeMemberId: "ali" }),
      makeKhatmPart(3, { status: "reading", assigneeMemberId: "ali" }),
      makeKhatmPart(4, { status: "done", assigneeMemberId: "ali" }),
    ]);
    const backgrounds = [1, 2, 3, 4].map((n) => cellStyle(n).backgroundColor);
    expect(backgrounds[0]).toBe("transparent");
    expect(new Set(backgrounds).size).toBe(4);
    expect(screen.getAllByText("AK")).toHaveLength(2);
  });
});

describe("KhatmGrid (pressable)", () => {
  it("makes each cell a labelled button that reports its part", async () => {
    const onPressPart = jest.fn();
    const part = makeKhatmPart(7, { status: "assigned", assigneeMemberId: "ali" });
    await renderGrid([makeKhatmPart(6), part], onPressPart);
    const cell = screen.getByTestId("khatm-part-7");
    expect(cell.props.accessibilityLabel).toBe("Juz 7, Claimed, Ali Khan");
    expect(screen.getAllByRole("button")).toHaveLength(2);
    await fireEvent.press(cell);
    expect(onPressPart).toHaveBeenCalledWith(part);
  });
});

describe("KhatmLegend", () => {
  it("keys every status plus the idle marker", async () => {
    await renderWithTheme(<KhatmLegend />);
    for (const label of ["Open", "Claimed", "Reading", "Done", "idle for a while"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    // Shape and glyph, never colour alone: only "done" carries the ✓.
    expect(screen.getAllByText("✓")).toHaveLength(1);
  });

  it("draws the open swatch dashed and the others solid", async () => {
    await renderWithTheme(<KhatmLegend />);
    const swatchOf = (label: string) => {
      // legend item = [swatch, label]
      const swatch = parentOf(screen.getByText(label)).children[0];
      if (!swatch || typeof swatch === "string") throw new Error(`no swatch for ${label}`);
      return flattenStyle(swatch.props.style);
    };
    expect(swatchOf("Open")).toMatchObject({ borderStyle: "dashed" });
    expect(swatchOf("Claimed")).toMatchObject({ borderStyle: "solid" });
    expect(swatchOf("Reading")).toMatchObject({ borderStyle: "solid" });
    expect(swatchOf("Done")).toMatchObject({ borderStyle: "solid" });
    expect(swatchOf("Done").backgroundColor).not.toBe(swatchOf("Open").backgroundColor);
  });
});
