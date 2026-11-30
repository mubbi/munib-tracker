import { fireEvent, screen } from "@testing-library/react-native";

import {
  DateField,
  localeDateOrder,
  parseTypedDate,
  weekStartFor,
} from "@/components/ui/date-field";
import i18n from "@/i18n";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);
const field = () => screen.getByLabelText(/^Due,/);

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("weekStartFor — Intl week data", () => {
  type FakeLocale = { getWeekInfo?: () => { firstDay?: number }; weekInfo?: { firstDay?: number } };
  const withLocale = (locale: FakeLocale) =>
    jest.spyOn(Intl, "Locale").mockImplementation(() => locale as unknown as Intl.Locale);

  it("reads the legacy weekInfo property when getWeekInfo is missing", () => {
    withLocale({ weekInfo: { firstDay: 7 } });
    expect(weekStartFor("de-DE")).toBe(0);
  });

  it("maps Intl's Monday-first numbering onto Sunday = 0", () => {
    withLocale({ getWeekInfo: () => ({ firstDay: 6 }) });
    expect(weekStartFor("de-DE")).toBe(6);
  });

  it.each([
    ["no week data", {}],
    ["a non-numeric first day", { weekInfo: {} }],
    ["a first day below 1", { getWeekInfo: () => ({ firstDay: 0 }) }],
    ["a first day above 7", { getWeekInfo: () => ({ firstDay: 8 }) }],
  ] as const)("falls back to the language table on %s", (_, locale) => {
    withLocale(locale);
    // en-GB has a region, so the table only applies once Intl gives nothing usable.
    expect(weekStartFor("en-GB")).toBe(0);
    expect(weekStartFor("de-DE")).toBe(1);
  });

  it("falls back to the table when Intl.Locale throws", () => {
    jest.spyOn(Intl, "Locale").mockImplementation(() => {
      throw new RangeError("unsupported");
    });
    expect(weekStartFor("fa-IR")).toBe(6);
    expect(weekStartFor("xx-YY")).toBe(1);
  });
});

describe("localeDateOrder fallbacks", () => {
  it("uses month / day / year for a tag Intl rejects", () => {
    expect(localeDateOrder("not_a_tag")).toEqual(["month", "day", "year"]);
  });

  it("uses month / day / year when the formatter omits a field", () => {
    jest.spyOn(Intl, "DateTimeFormat").mockImplementation(
      () =>
        ({
          formatToParts: () => [
            { type: "year", value: "2026" },
            { type: "literal", value: "-" },
            { type: "month", value: "12" },
          ],
        }) as unknown as Intl.DateTimeFormat,
    );
    expect(localeDateOrder("de-DE")).toEqual(["month", "day", "year"]);
  });
});

describe("parseTypedDate — part count", () => {
  it("rejects input that does not have exactly three parts", () => {
    expect(parseTypedDate("12/2026", ["day", "month", "year"])).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("DateField calendar sheet", () => {
  it("steps to the next and previous month, padding the first week", async () => {
    await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={() => {}} />);
    await fireEvent.press(field());
    expect(screen.getByText("March 2026")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText(t("calendar.nextMonth")));
    expect(screen.getByText("April 2026")).toBeTruthy();
    // 2026-04-01 is a Wednesday: three empty cells come first in a Sunday-first week.
    expect(screen.getAllByLabelText(/, April \d+, 2026$/)[0]?.props.accessibilityLabel).toBe(
      "Wednesday, April 1, 2026",
    );

    await fireEvent.press(screen.getByLabelText(t("calendar.prevMonth")));
    await fireEvent.press(screen.getByLabelText(t("calendar.prevMonth")));
    expect(screen.getByText("February 2026")).toBeTruthy();
  });

  it("disables days after maxDay", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <DateField label="Due" value="2026-03-05" onChange={onChange} maxDay="2026-03-10" />,
    );
    await fireEvent.press(field());

    const late = screen.getByLabelText(/March 20, 2026/);
    expect(late.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    await fireEvent.press(late);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("cancels without changing the value", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={onChange} />);
    await fireEvent.press(field());

    await fireEvent.press(screen.getByText(t("common.cancel")));

    expect(field().props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes from the scrim", async () => {
    await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={() => {}} />);
    await fireEvent.press(field());

    // The scrim sits beside the modal card, so RNTL treats it as hidden from assistive tech.
    await fireEvent.press(
      screen.getByLabelText(t("common.close"), { includeHiddenElements: true }),
    );

    expect(field().props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
  });

  it("opens on today's month when no day is set", async () => {
    jest.useFakeTimers({ now: new Date(2026, 6, 15, 12) });
    await renderWithTheme(<DateField label="Due" value={undefined} onChange={() => {}} />);

    expect(field().props.accessibilityLabel).toBe(`Due, ${t("uiField.chooseDate")}`);
    await fireEvent.press(field());
    expect(screen.getByText("July 2026")).toBeTruthy();
  });

  it("offers no clear action for a required field", async () => {
    await renderWithTheme(
      <DateField label="Due" value="2026-03-05" required onChange={() => {}} />,
    );
    await fireEvent.press(field());

    expect(screen.queryByText(t("uiField.clearDate"))).toBeNull();
  });
});

describe("DateField touch field", () => {
  it("drops the helper hint while an error is shown", async () => {
    await renderWithTheme(
      <DateField
        label="Due"
        value=""
        helperText="When it is due"
        error="Required"
        onChange={() => {}}
      />,
    );

    expect(field().props.accessibilityHint).toBeUndefined();
    expect(screen.getByText("Required")).toBeTruthy();
  });

  it("reads the helper as its hint without an error", async () => {
    await renderWithTheme(
      <DateField label="Due" value="" helperText="When it is due" onChange={() => {}} />,
    );

    expect(field().props.accessibilityHint).toBe("When it is due");
  });

  it("highlights the field while it has focus", async () => {
    await renderWithTheme(<DateField label="Due" value="" onChange={() => {}} />);
    const resting = flattenStyle(field().props.style).borderColor;

    await fireEvent(field(), "focus");
    const focused = flattenStyle(field().props.style).borderColor;
    expect(focused).not.toBe(resting);

    await fireEvent(field(), "blur");
    expect(flattenStyle(field().props.style).borderColor).toBe(resting);
  });

  it("dims and disables the field when disabled", async () => {
    await renderWithTheme(<DateField label="Due" value="" disabled onChange={() => {}} />);

    expect(field().props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    expect(flattenStyle(field().props.style).opacity).toBeLessThan(1);
  });

  it("shows the ISO day when the engine cannot format dates", async () => {
    const original = Date.prototype.toLocaleDateString;
    jest.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (
      this: Date,
      locales,
      options,
    ) {
      if (options?.dateStyle || options?.day === "2-digit") throw new RangeError("no ICU");
      return original.call(this, locales, options);
    });
    await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={() => {}} />);

    expect(screen.getByText("2026-03-05")).toBeTruthy();
  });

  it("formats with English when the app language is unset", async () => {
    const language = i18n.language;
    i18n.language = "";
    try {
      await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={() => {}} />);
      expect(screen.getByText("Mar 5, 2026")).toBeTruthy();
    } finally {
      i18n.language = language;
    }
  });
});

describe("DateField touch field on web", () => {
  let restore = () => {};
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    restore = setPlatform({ OS: "web" });
  });
  afterEach(() => {
    restore();
    window.matchMedia = originalMatchMedia;
  });

  it("stays a button when matchMedia is unavailable", async () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    await renderWithTheme(<DateField label="Due" value="" onChange={() => {}} />);

    expect(field().props["aria-haspopup"]).toBe("dialog");
    expect(field().props["aria-invalid"]).toBeUndefined();
    expect(field().props["aria-describedby"]).toBeUndefined();
  });

  it("stays a button when matchMedia returns nothing", async () => {
    window.matchMedia = (() => undefined) as unknown as typeof window.matchMedia;
    await renderWithTheme(<DateField label="Due" value="" onChange={() => {}} />);

    expect(field().props["aria-haspopup"]).toBe("dialog");
  });

  it("stays a button when matchMedia throws", async () => {
    window.matchMedia = (() => {
      throw new Error("blocked");
    }) as unknown as typeof window.matchMedia;
    await renderWithTheme(<DateField label="Due" value="" onChange={() => {}} />);

    expect(field().props["aria-haspopup"]).toBe("dialog");
  });

  it("links the error message and marks the field invalid", async () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    await renderWithTheme(<DateField label="Due" value="" error="Required" onChange={() => {}} />);

    expect(field().props["aria-invalid"]).toBe(true);
    expect(field().props["aria-describedby"]).toEqual(expect.any(String));
  });

  it("links the helper text without marking the field invalid", async () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    await renderWithTheme(
      <DateField label="Due" value="" helperText="When it is due" onChange={() => {}} />,
    );

    expect(field().props["aria-invalid"]).toBeUndefined();
    expect(field().props["aria-describedby"]).toEqual(expect.any(String));
  });
});

describe("DateField typed entry (desktop web) — edge cases", () => {
  let restore = () => {};
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    restore = setPlatform({ OS: "web" });
    window.matchMedia = ((query: string) => ({
      matches: query.includes("pointer: fine"),
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    restore();
    window.matchMedia = originalMatchMedia;
  });

  const input = () => screen.getByLabelText("Due");

  it("clears the value when the typed text is erased", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={onChange} />);

    await fireEvent.changeText(input(), "");

    expect(onChange).toHaveBeenLastCalledWith("");
    expect(input().props["aria-invalid"]).toBeUndefined();
  });

  it("rejects a day after maxDay only once typing ends", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <DateField label="Due" value="" onChange={onChange} maxDay="2026-03-10" />,
    );

    await fireEvent.changeText(input(), "03/20/2026");
    expect(screen.queryByText(/or earlier/)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    await fireEvent(input(), "blur");
    expect(screen.getByText(/or earlier/)).toBeTruthy();
    expect(input().props["aria-invalid"]).toBe(true);
    expect(input().props.accessibilityHint).toBeUndefined();
  });

  it("accepts a typed day inside both bounds", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <DateField
        label="Due"
        value=""
        onChange={onChange}
        minDay="2026-03-01"
        maxDay="2026-03-10"
      />,
    );

    await fireEvent.changeText(input(), "03/05/2026");

    expect(onChange).toHaveBeenLastCalledWith("2026-03-05");
  });

  it("keeps an unreadable draft on blur and does not re-report the same value", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<DateField label="Due" value="" onChange={onChange} />);

    await fireEvent.changeText(input(), "31/31");
    await fireEvent(input(), "blur");

    expect(input().props.value).toBe("31/31");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reformats a valid draft on blur without reporting an unchanged day", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={onChange} />);

    await fireEvent(input(), "focus");
    await fireEvent.changeText(input(), "2026-03-05");
    await fireEvent(input(), "blur");

    expect(input().props.value).toBe("03/05/2026");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps the user's text while focused, then syncs to an outside change", async () => {
    await renderWithTheme(<DateField label="Due" value="2026-03-05" onChange={() => {}} />);

    await fireEvent(input(), "focus");
    await fireEvent.changeText(input(), "03/0");
    await screen.rerender(<DateField label="Due" value="2026-04-01" onChange={() => {}} />);
    expect(input().props.value).toBe("03/0");

    await fireEvent(input(), "blur");
    await screen.rerender(<DateField label="Due" value="" onChange={() => {}} />);
    expect(input().props.value).toBe("");
  });

  it("marks a required field and links the helper text", async () => {
    await renderWithTheme(
      <DateField label="Due" value="" required helperText="When it is due" onChange={() => {}} />,
    );

    expect(input().props["aria-required"]).toBe(true);
    expect(input().props["aria-describedby"]).toEqual(expect.any(String));
    expect(input().props.accessibilityHint).toBe("When it is due");
  });

  it("locks the input and the calendar button when disabled", async () => {
    await renderWithTheme(<DateField label="Due" value="" disabled onChange={() => {}} />);

    expect(input().props.editable).toBe(false);
    expect(
      screen.getByLabelText(`Due, ${t("uiField.chooseDate")}`).props.accessibilityState,
    ).toEqual(expect.objectContaining({ disabled: true }));
  });
});
