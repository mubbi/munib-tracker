import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capture, type Screenshot } from "@/lib/screenshots";
import { mergeMessages } from "@/messages";
import ar from "@/messages/ar";
import en from "@/messages/en";
import { renderWithIntl } from "@/test-support/intl";
import { ProductTour, type TourShots } from "./product-tour";

const analytics = vi.hoisted(() => ({
  trackCtaClick: vi.fn(),
  trackSelectContent: vi.fn(),
}));
vi.mock("@/lib/analytics", () => analytics);

afterEach(() => {
  analytics.trackCtaClick.mockReset();
  analytics.trackSelectContent.mockReset();
});

function shots(locale: "en" | "ar" = "en"): TourShots {
  return {
    salah: capture("iphone", "tracker", locale),
    qaza: capture("android", "qaza", locale),
    zikr: capture("android-tablet", "zikr", locale),
    quran: capture("ipad", "quran", locale),
  };
}

function renderIn(locale: string, messages: typeof en, ui: ReactElement) {
  return render(
    <NextIntlClientProvider locale={locale as "en"} messages={messages} timeZone="UTC">
      {ui}
    </NextIntlClientProvider>,
  );
}

const selectedTab = () => screen.getByRole("tab", { selected: true });

describe("ProductTour", () => {
  it("starts on the Salah tab with its capture and device caption", () => {
    renderWithIntl(<ProductTour shots={shots()} />);
    expect(screen.getByRole("tablist", { name: "App features" })).toBeInTheDocument();
    expect(selectedTab()).toHaveTextContent("Salah");
    expect(selectedTab()).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "Qaza" })).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", selectedTab().id);
    expect(screen.getByText("Completed, delayed, missed and Qaza")).toBeInTheDocument();
    expect(screen.getByText("Shown on iPhone")).toBeInTheDocument();
  });

  it("switches tabs on click and reports the selection", () => {
    renderWithIntl(<ProductTour shots={shots()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Qaza" }));
    expect(selectedTab()).toHaveTextContent("Qaza");
    expect(screen.getByText("Shown on an Android phone")).toBeInTheDocument();
    expect(analytics.trackSelectContent).toHaveBeenCalledWith({
      content_type: "product_tour",
      item_id: "qaza",
      placement: "home",
    });
  });

  it("moves with arrow, Home and End keys and ignores other keys (LTR)", () => {
    renderWithIntl(<ProductTour shots={shots()} />);
    fireEvent.keyDown(selectedTab(), { key: "ArrowRight" });
    expect(selectedTab()).toHaveTextContent("Qaza");
    expect(document.activeElement).toBe(selectedTab());
    fireEvent.keyDown(selectedTab(), { key: "End" });
    expect(selectedTab()).toHaveTextContent("Qur'an");
    expect(screen.getByText("Shown on iPad")).toBeInTheDocument();
    fireEvent.keyDown(selectedTab(), { key: "ArrowRight" });
    expect(selectedTab()).toHaveTextContent("Salah");
    fireEvent.keyDown(selectedTab(), { key: "ArrowLeft" });
    expect(selectedTab()).toHaveTextContent("Qur'an");
    fireEvent.keyDown(selectedTab(), { key: "Home" });
    expect(selectedTab()).toHaveTextContent("Salah");
    analytics.trackSelectContent.mockClear();
    fireEvent.keyDown(selectedTab(), { key: "Enter" });
    expect(selectedTab()).toHaveTextContent("Salah");
    expect(analytics.trackSelectContent).not.toHaveBeenCalled();
  });

  it("reverses the arrow keys in RTL", () => {
    renderIn("ar", mergeMessages(en, ar), <ProductTour shots={shots("ar")} />);
    const [first, second] = screen.getAllByRole("tab");
    if (!first || !second) throw new Error("missing tabs");
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(second).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(second, { key: "ArrowRight" });
    expect(first).toHaveAttribute("aria-selected", "true");
  });

  it("treats an unknown locale as LTR", () => {
    renderIn("xx", en, <ProductTour shots={shots()} />);
    fireEvent.keyDown(selectedTab(), { key: "ArrowRight" });
    expect(selectedTab()).toHaveTextContent("Qaza");
  });

  it("tracks the tab's call to action", () => {
    renderWithIntl(<ProductTour shots={shots()} />);
    const cta = screen.getByRole("link", { name: /.+/ });
    expect(cta).toHaveAttribute("href", "/en/features/salah-tracker");
    fireEvent.click(cta);
    expect(analytics.trackCtaClick).toHaveBeenCalledWith("explore_features", "home_tour");
  });

  it("renders a capture whose frame has no stage fit without sizing classes", () => {
    const tv: Screenshot = { ...capture("ipad", "quran"), frame: "tv" };
    const { container } = renderWithIntl(<ProductTour shots={{ ...shots(), salah: tv }} />);
    expect(screen.getByText("Shown on iPad")).toBeInTheDocument();
    expect(container.querySelector("figure img")).toBeInTheDocument();
    expect(container.querySelector("figure .w-\\[200px\\]")).toBeNull();
  });
});
