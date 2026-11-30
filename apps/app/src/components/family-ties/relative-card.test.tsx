import { fireEvent, screen } from "@testing-library/react-native";

import type { RelativeRecord } from "@/lib/family-ties/family-ties-store";
import { renderWithTheme } from "@/test-support/render";

import { RelativeCard } from "./relative-card";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

const TODAY = "2026-11-30";

function buildRelative(overrides: Partial<RelativeRecord> = {}): RelativeRecord {
  return {
    id: "rel_1",
    updatedAt: "2026-11-01T00:00:00.000Z",
    type: "relative",
    name: "Amina",
    kinship: "mother",
    cadenceDays: 2,
    createdAt: "2026-10-01T00:00:00.000Z",
    ...overrides,
  } as RelativeRecord;
}

async function renderCard(
  relative: Partial<RelativeRecord> = {},
  props: { due?: boolean; today?: string } = {},
) {
  const handlers = {
    onEdit: jest.fn(),
    onContact: jest.fn(),
    onLog: jest.fn(),
    onDua: jest.fn(),
  };
  await renderWithTheme(
    <RelativeCard
      relative={buildRelative(relative)}
      due={props.due ?? false}
      today={"today" in props ? props.today : TODAY}
      {...handlers}
    />,
  );
  return handlers;
}

describe("RelativeCard", () => {
  it("shows name, kinship and 'no contact yet'; the header opens the editor", async () => {
    const { onEdit } = await renderCard();
    expect(screen.getByText("Amina")).toBeTruthy();
    expect(screen.getByText("Mother")).toBeTruthy();
    expect(screen.getByText("No contact logged yet")).toBeTruthy();
    expect(screen.queryByText("A good day to reach out")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Edit Amina" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("marks a due relative with a gentle pill", async () => {
    await renderCard({}, { due: true });
    expect(screen.getByText("A good day to reach out")).toBeTruthy();
  });

  it("says 'in touch today' with the contact kind", async () => {
    await renderCard({ lastContact: { date: TODAY, kind: "visit" } });
    expect(screen.getByText("In touch today (Visit)")).toBeTruthy();
  });

  it("falls back to 'Call' when today's contact has no kind (malformed synced record)", async () => {
    await renderCard({ lastContact: { date: TODAY } as RelativeRecord["lastContact"] });
    expect(screen.getByText("In touch today (Call)")).toBeTruthy();
  });

  it("counts the days since the last contact", async () => {
    await renderCard({ lastContact: { date: "2026-11-25", kind: "call" } });
    expect(screen.getByText("Last in touch 5 days ago")).toBeTruthy();
  });

  it("defaults 'today' to the local date", async () => {
    jest.useFakeTimers({ now: new Date(2026, 10, 30, 12, 0, 0), doNotFake: ["nextTick"] });
    try {
      await renderCard({ lastContact: { date: "2026-11-29", kind: "call" } }, { today: undefined });
      expect(screen.getByText("Last in touch 1 day ago")).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("without a phone: Make dua replaces Call and there is no More menu", async () => {
    const { onDua, onLog, onContact } = await renderCard({ phone: "12" });
    expect(screen.queryByText("Call")).toBeNull();
    expect(screen.queryByLabelText("More actions for Amina")).toBeNull();
    await fireEvent.press(screen.getByText("Make dua"));
    expect(onDua).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Log contact"));
    expect(onLog).toHaveBeenCalledTimes(1);
    expect(onContact).not.toHaveBeenCalled();
  });

  it("with a phone: Call contacts by phone", async () => {
    const { onContact } = await renderCard({ phone: "+44 20 7946 0000" });
    await fireEvent.press(screen.getByText("Call"));
    expect(onContact).toHaveBeenCalledWith("call");
  });

  it("the More sheet offers Message, WhatsApp and Make dua, and closes after a choice", async () => {
    const { onContact, onDua } = await renderCard({ phone: "+44 20 7946 0000" });
    expect(screen.queryByTestId("sheet")).toBeNull();

    await fireEvent.press(screen.getByLabelText("More actions for Amina"));
    await fireEvent.press(screen.getByText("Message"));
    expect(onContact).toHaveBeenLastCalledWith("sms");
    expect(screen.queryByTestId("sheet")).toBeNull();

    await fireEvent.press(screen.getByLabelText("More actions for Amina"));
    await fireEvent.press(screen.getByText("WhatsApp"));
    expect(onContact).toHaveBeenLastCalledWith("whatsapp");

    await fireEvent.press(screen.getByLabelText("More actions for Amina"));
    await fireEvent.press(screen.getByText("Make dua"));
    expect(onDua).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("sheet")).toBeNull();

    await fireEvent.press(screen.getByLabelText("More actions for Amina"));
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("a deceased relative has no contact actions", async () => {
    await renderCard({ deceased: true, phone: "+44 20 7946 0000" });
    expect(screen.queryByText("Call")).toBeNull();
    expect(screen.queryByText("Log contact")).toBeNull();
    expect(screen.queryByText("Make dua")).toBeNull();
  });
});
