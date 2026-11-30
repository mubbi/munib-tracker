import { fireEvent, screen } from "@testing-library/react-native";

import { KhatmPartSheet } from "@/components/circles/khatm/khatm-part-sheet";
import { makeCircleMember, makeKhatmPart } from "@/test-support/circles";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

const members = [
  makeCircleMember({ memberId: "me", isMe: true, displayName: "Me" }),
  makeCircleMember({ memberId: "ali", displayName: "Ali Khan" }),
];

async function renderSheet(
  part: ReturnType<typeof makeKhatmPart>,
  onReciteAlong: jest.Mock | null = jest.fn(),
) {
  const onAction = jest.fn();
  await renderWithTheme(
    <KhatmPartSheet
      part={part}
      unit="juz"
      khatm={{ status: "active", assignmentMode: "self_pick", deadlinePassed: false }}
      members={members}
      myMemberId="me"
      isManager={false}
      busy={false}
      onClose={jest.fn()}
      onAction={onAction}
      onAssign={jest.fn()}
      onReciteAlong={onReciteAlong ?? undefined}
    />,
  );
  return { onAction };
}

describe("KhatmPartSheet recite along (D68)", () => {
  it("offers recite-along on my own unfinished part, without completing it", async () => {
    const onReciteAlong = jest.fn();
    const part = makeKhatmPart(30, { status: "reading", assigneeMemberId: "me" });
    const { onAction } = await renderSheet(part, onReciteAlong);
    await fireEvent.press(screen.getByText("Recite along"));
    expect(onReciteAlong).toHaveBeenCalledWith(part);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("is not offered on someone else's part", async () => {
    await renderSheet(makeKhatmPart(3, { status: "reading", assigneeMemberId: "ali" }));
    expect(screen.queryByText("Recite along")).toBeNull();
  });

  it("is not offered on a part that is done", async () => {
    await renderSheet(makeKhatmPart(4, { status: "done", assigneeMemberId: "me" }));
    expect(screen.queryByText("Recite along")).toBeNull();
  });

  it("is hidden when the host passes no handler (TV / practice unavailable)", async () => {
    await renderSheet(makeKhatmPart(5, { status: "assigned", assigneeMemberId: "me" }), null);
    expect(screen.queryByText("Recite along")).toBeNull();
  });
});

type SheetProps = Parameters<typeof KhatmPartSheet>[0];

async function renderWith(overrides: Partial<SheetProps>) {
  const props: SheetProps = {
    part: makeKhatmPart(1),
    unit: "juz",
    khatm: { status: "active", assignmentMode: "self_pick", deadlinePassed: false },
    members,
    myMemberId: "me",
    isManager: false,
    busy: false,
    onClose: jest.fn(),
    onAction: jest.fn(),
    onAssign: jest.fn(),
    ...overrides,
  };
  const view = await renderWithTheme(<KhatmPartSheet {...props} />);
  return { ...props, view };
}

describe("KhatmPartSheet actions", () => {
  it("renders nothing while no part is open", async () => {
    await renderWith({ part: null });
    expect(screen.queryByText("Cancel")).toBeNull();
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("claims an open part and shows the bare status", async () => {
    const part = makeKhatmPart(2);
    const { onAction, onClose } = await renderWith({ part });
    expect(screen.getByText("Juz 2")).toBeTruthy();
    expect(screen.getByText("Open")).toBeTruthy();
    await fireEvent.press(screen.getByText("Claim this part"));
    expect(onAction).toHaveBeenCalledWith(part, "claim");
    await fireEvent.press(screen.getByText("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lists my part's actions with the assignee's name", async () => {
    const part = makeKhatmPart(3, { status: "assigned", assigneeMemberId: "me" });
    const { onAction } = await renderWith({ part });
    expect(screen.getByText("Claimed · You")).toBeTruthy();
    for (const label of ["Read", "I'm reading it", "Done", "Give it back"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    await fireEvent.press(screen.getByText("Give it back"));
    expect(onAction).toHaveBeenCalledWith(part, "release");
  });

  it("disables every action while busy", async () => {
    const { onAction } = await renderWith({
      part: makeKhatmPart(3, { status: "reading", assigneeMemberId: "me" }),
      busy: true,
    });
    await fireEvent.press(screen.getByText("Done"));
    expect(onAction).not.toHaveBeenCalled();
  });

  it("says a done part has been read", async () => {
    await renderWith({ part: makeKhatmPart(4, { status: "done", assigneeMemberId: "ali" }) });
    expect(screen.getByText("This part has been read. May Allah accept it.")).toBeTruthy();
  });

  it("has nothing to offer on someone else's part", async () => {
    await renderWith({ part: makeKhatmPart(5, { status: "reading", assigneeMemberId: "ali" }) });
    expect(screen.getByText("Nothing to do here right now.")).toBeTruthy();
    expect(screen.getByText("Reading · Ali Khan")).toBeTruthy();
  });

  it("reassures me (not the manager) about my own idle part", async () => {
    const stale = makeKhatmPart(6, { status: "assigned", assigneeMemberId: "me", stale: true });
    const note = "No rush — if you can't finish it, you can give it back for someone else to read.";
    await renderWith({ part: stale });
    expect(screen.getByText(note)).toBeTruthy();
  });

  it.each([
    ["the manager's own idle part", { isManager: true, part: { assigneeMemberId: "me" } }],
    ["someone else's idle part", { isManager: false, part: { assigneeMemberId: "ali" } }],
  ])("skips the idle note on %s", async (_name, { isManager, part }) => {
    await renderWith({
      isManager,
      part: makeKhatmPart(6, { status: "assigned", stale: true, ...part }),
    });
    expect(screen.queryByText(/No rush/)).toBeNull();
  });
});

describe("KhatmPartSheet assigning", () => {
  const roster = [
    makeCircleMember({ memberId: "me", isMe: true, displayName: "Me" }),
    makeCircleMember({ memberId: "anon", displayName: null as never }),
    makeCircleMember({ memberId: "kid", memberKind: "child", displayName: "Little one" }),
  ];

  it("lets a manager assign an open part to a user member (never a child profile)", async () => {
    const part = makeKhatmPart(8);
    const { onAssign } = await renderWith({ part, isManager: true, members: roster });
    await fireEvent.press(screen.getByText("Assign"));
    expect(screen.getByText("Who should read it?")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.queryByText("Little one")).toBeNull();
    // An open part has nothing to return to the pool.
    expect(screen.queryByText("Return it to the open parts")).toBeNull();
    await fireEvent.press(screen.getByText("Member"));
    expect(onAssign).toHaveBeenCalledWith(part, "anon");
  });

  it("returns a reassignable part to the pool", async () => {
    const part = makeKhatmPart(9, { status: "reading", assigneeMemberId: "ali" });
    const { onAssign } = await renderWith({
      part,
      isManager: true,
      khatm: { status: "active", assignmentMode: "creator_assigns", deadlinePassed: false },
    });
    await fireEvent.press(screen.getByText("Reassign"));
    expect(screen.getByText(/Ali Khan may still be reading this part/)).toBeTruthy();
    await fireEvent.press(screen.getByText("I've checked with them"));
    await fireEvent.press(screen.getByText("Return it to the open parts"));
    expect(onAssign).toHaveBeenCalledWith(part, null);
  });

  it("closes from 'Not yet' instead of reassigning", async () => {
    const { onClose, onAssign } = await renderWith({
      part: makeKhatmPart(10, { status: "assigned", assigneeMemberId: "ali", stale: true }),
      isManager: true,
    });
    await fireEvent.press(screen.getByText("Reassign"));
    await fireEvent.press(screen.getByText("Not yet"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAssign).not.toHaveBeenCalled();
  });

  it("names an unknown claimer generically and offers nobody without a roster", async () => {
    await renderWith({
      part: makeKhatmPart(11, { status: "assigned", assigneeMemberId: null, stale: true }),
      isManager: true,
      members: undefined,
    });
    await fireEvent.press(screen.getByText("Reassign"));
    expect(screen.getByText(/^Member may still be reading this part/)).toBeTruthy();
    await fireEvent.press(screen.getByText("I've checked with them"));
    expect(screen.getByText("Who should read it?")).toBeTruthy();
    expect(screen.queryByText("You")).toBeNull();
  });

  it("starts over at the actions when another part opens", async () => {
    const first = await renderWith({ part: makeKhatmPart(12), isManager: true });
    await fireEvent.press(screen.getByText("Assign"));
    expect(screen.getByText("Who should read it?")).toBeTruthy();
    await first.view.rerender(
      <KhatmPartSheet
        part={makeKhatmPart(13)}
        unit="juz"
        khatm={first.khatm}
        members={members}
        myMemberId="me"
        isManager
        busy={false}
        onClose={first.onClose}
        onAction={first.onAction}
        onAssign={first.onAssign}
      />,
    );
    expect(screen.queryByText("Who should read it?")).toBeNull();
    expect(screen.getByText("Claim this part")).toBeTruthy();
  });
});
