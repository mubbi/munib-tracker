import { screen } from "@testing-library/react-native";

import type { VisibleNudges } from "@/lib/circles/partner";
import { makeNudge } from "@/test-support/circles";
import { renderWithTheme } from "@/test-support/render";

import { PartnerReceivedCard } from "./partner-received-card";

const RETURN_DUA = "You could return the kindness with a dua for your circle.";

function renderCard(nudges: Partial<VisibleNudges>, duasToday = 0) {
  const full: VisibleNudges = { duas: [], reminder: null, ...nudges };
  return renderWithTheme(<PartnerReceivedCard nudges={full} duasToday={duasToday} />);
}

describe("PartnerReceivedCard", () => {
  it("renders nothing without duas or a reminder", async () => {
    await renderCard({});
    expect(screen.queryByText("For you")).toBeNull();
  });

  it("says someone made dua today and invites a dua back", async () => {
    await renderCard({ duas: [makeNudge()] }, 1);
    expect(screen.getByText("For you")).toBeTruthy();
    expect(screen.getByText("Someone made dua for you today.")).toBeTruthy();
    expect(screen.getByText(RETURN_DUA)).toBeTruthy();
    expect(screen.queryByTestId("partner-reminder-received")).toBeNull();
  });

  it("falls back to this week's wording when none came today", async () => {
    await renderCard({ duas: [makeNudge()] }, 0);
    expect(screen.getByText("Someone made dua for you this week.")).toBeTruthy();
  });

  it("shows only the gentle reminder", async () => {
    await renderCard({ reminder: makeNudge({ kind: "reminder" }) });
    expect(screen.getByText(/A gentle reminder from your circle/)).toBeTruthy();
    expect(screen.queryByTestId("partner-dua-received")).toBeNull();
    expect(screen.queryByText(RETURN_DUA)).toBeNull();
  });
});
