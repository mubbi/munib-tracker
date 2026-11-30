import { fireEvent, screen } from "@testing-library/react-native";

import { TimetableDateColumnQuestion } from "@/components/masjid/timetable-date-column-question";
import { renderWithTheme } from "@/test-support/render";

describe("TimetableDateColumnQuestion", () => {
  it("labels each column by its header and reports the picked column id", async () => {
    const onChoose = jest.fn();
    await renderWithTheme(
      <TimetableDateColumnQuestion
        columns={[
          { id: 0, header: "hijri", first: 1, last: 30 },
          { id: 1, header: "gregorian", first: 20, last: 19 },
          { id: 2, header: null, first: 5, last: 4 },
        ]}
        onChoose={onChoose}
      />,
    );
    expect(screen.getByText("Which column is the date?")).toBeTruthy();
    expect(screen.getByText("Days 1 to 30 · Hijri")).toBeTruthy();
    expect(screen.getByText("Days 5 to 4")).toBeTruthy();
    await fireEvent.press(screen.getByText("Days 20 to 19 · Date"));
    expect(onChoose).toHaveBeenCalledWith(1);
  });
});
