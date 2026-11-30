import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackCookieConsent } from "@/lib/analytics";
import { CONSENT_STORAGE_KEY, type ConsentItemDef } from "@/lib/consent-storage";
import { openCookiePreferences } from "@/lib/cookie-preferences-events";
import { trackGtagPageView } from "@/lib/gtag";
import { renderWithIntl } from "@/test-support/intl";
import { CONSENT_DELAY_MS, CookieConsentBanner } from "./cookie-consent-banner";

const state = vi.hoisted(() => ({
  gaId: "G-TEST123" as string | null,
  items: [] as ConsentItemDef[],
}));

vi.mock("@/lib/analytics");
vi.mock("@/lib/gtag", async (original) => ({
  ...(await original<typeof import("@/lib/gtag")>()),
  getGaMeasurementId: () => state.gaId,
  applyAnalyticsFromCookiePreferences: vi.fn(),
  trackGtagPageView: vi.fn(),
}));
vi.mock("@/lib/consent-storage", async (original) => {
  const actual = await original<typeof import("@/lib/consent-storage")>();
  state.items.push(...actual.CONSENT_ITEMS);
  return { ...actual, CONSENT_ITEMS: state.items };
});

const DEFAULT_ITEMS: ConsentItemDef[] = [
  { id: "essential", required: true },
  { id: "analytics", required: false },
];

function setItems(items: ConsentItemDef[]) {
  state.items.splice(0, state.items.length, ...items);
}

function store(preferences: { essential: boolean; analytics: boolean }, version = "1.0") {
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ preferences, version }));
}

function stored() {
  const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
  return raw ? JSON.parse(raw).preferences : null;
}

const analyticsSwitch = () => screen.getByRole("switch", { name: /Analytics/ });

describe("CookieConsentBanner preferences", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.clearAllMocks();
    state.gaId = "G-TEST123";
    setItems(DEFAULT_ITEMS);
  });
  afterEach(() => vi.useRealTimers());

  it("renders nothing, ever, without a GA measurement id", () => {
    state.gaId = null;
    const { container } = renderWithIntl(<CookieConsentBanner />);
    act(() => vi.advanceTimersByTime(CONSENT_DELAY_MS * 2));
    act(() => openCookiePreferences());
    expect(container).toBeEmptyDOMElement();
  });

  it("reopens the settings from the footer with the stored choices, and closes", () => {
    store({ essential: true, analytics: true });
    renderWithIntl(<CookieConsentBanner />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => openCookiePreferences());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(analyticsSwitch()).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reopens with analytics off when nothing is stored", () => {
    renderWithIntl(<CookieConsentBanner />);
    act(() => openCookiePreferences());
    expect(analyticsSwitch()).toHaveAttribute("aria-checked", "false");
  });

  it("toggles analytics and saves the choice, sending a page view when allowed", () => {
    renderWithIntl(<CookieConsentBanner />);
    act(() => openCookiePreferences());
    const essential = screen.getByRole("switch", { name: /Essential/ });
    expect(essential).toBeDisabled();
    expect(screen.getByText("Always on")).toBeInTheDocument();
    fireEvent.click(analyticsSwitch());
    expect(analyticsSwitch()).toHaveAttribute("aria-checked", "true");
    fireEvent.click(analyticsSwitch());
    fireEvent.click(analyticsSwitch());
    fireEvent.click(screen.getByRole("button", { name: "Save choices" }));
    expect(stored()).toEqual({ essential: true, analytics: true });
    expect(trackCookieConsent).toHaveBeenCalledWith("save_choices", { analytics: true });
    expect(trackGtagPageView).toHaveBeenCalledWith(window.location.pathname);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes back from the details view to the summary on a first-visit prompt", () => {
    renderWithIntl(<CookieConsentBanner />);
    act(() => vi.advanceTimersByTime(CONSENT_DELAY_MS));
    fireEvent.click(screen.getByRole("button", { name: "Choose what to allow" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose what to allow" })).toBeInTheDocument();
  });

  it("asks again, starting from the old choices, when the stored version is outdated", () => {
    store({ essential: true, analytics: true }, "0.9");
    renderWithIntl(<CookieConsentBanner />);
    act(() => vi.advanceTimersByTime(CONSENT_DELAY_MS));
    fireEvent.click(screen.getByRole("button", { name: "Choose what to allow" }));
    expect(analyticsSwitch()).toHaveAttribute("aria-checked", "true");
  });

  it("skips unknown categories and never turns essential storage off", () => {
    setItems([
      { id: "essential", required: false },
      { id: "marketing" as ConsentItemDef["id"], required: false },
      { id: "analytics", required: false },
    ]);
    renderWithIntl(<CookieConsentBanner />);
    act(() => openCookiePreferences());
    expect(screen.getAllByRole("switch")).toHaveLength(2);
    const essential = screen.getByRole("switch", { name: /Essential/ });
    fireEvent.click(essential);
    expect(essential).toHaveAttribute("aria-checked", "true");
  });
});
