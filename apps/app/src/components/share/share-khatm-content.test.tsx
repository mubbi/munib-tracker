import { screen } from "@testing-library/react-native";

import { ShareKhatmContent } from "@/components/share/share-khatm-content";
import { renderWithTheme } from "@/test-support/render";

const fillWidth = () =>
  (screen.getByTestId("share-khatm-bar").props.children as { props: { style: object[] } }).props
    .style[1];

describe("ShareKhatmContent", () => {
  it("shows the title, group, intention, progress and status", async () => {
    await renderWithTheme(
      <ShareKhatmContent
        title="Ramadan khatm"
        circleName="Family"
        intentionLine="Intention: For grandmother"
        fraction={0.5}
        progressLabel="15 of 30 done"
        statusLine="Round 2 · 3 days left"
      />,
    );
    for (const text of [
      "Ramadan khatm",
      "Family",
      "Intention: For grandmother",
      "15 of 30 done",
      "Round 2 · 3 days left",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(fillWidth()).toMatchObject({ width: "50%" });
  });

  it("draws a static, clamped bar and skips the optional lines", async () => {
    await renderWithTheme(
      <ShareKhatmContent title="T" circleName="C" fraction={1.4} progressLabel="30 of 30 done" />,
    );
    expect(fillWidth()).toMatchObject({ width: "100%" });
    expect(screen.queryByText(/Intention/)).toBeNull();
  });
});
