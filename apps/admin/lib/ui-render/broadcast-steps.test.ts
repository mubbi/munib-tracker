// @vitest-environment jsdom
/**
 * Render tests for the broadcast wizard's three steps
 * (`components/notifications/broadcast-step-{message,target,review}.tsx`). They
 * live under lib/ because the admin Vitest config only collects `lib/**` tests.
 */
import { ADMIN_BROADCAST_TEMPLATES, ADMIN_BROADCAST_TITLE_MAX } from "@munib-tracker/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type ComponentProps, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BroadcastStepMessage } from "@/components/notifications/broadcast-step-message";
import { BroadcastStepReview } from "@/components/notifications/broadcast-step-review";
import { BroadcastStepTarget } from "@/components/notifications/broadcast-step-target";
import { INITIAL_STATE, type WizardState } from "@/components/notifications/broadcast-wizard-state";

afterEach(() => {
  cleanup();
});

const state = (over: Partial<WizardState> = {}): WizardState => ({ ...INITIAL_STATE, ...over });

/** The control inside the `<label>` whose text starts with `label`. */
function control<T extends HTMLElement>(label: string | RegExp): T {
  return screen.getByLabelText(label) as T;
}

describe("BroadcastStepMessage", () => {
  function renderMessage(over: Partial<ComponentProps<typeof BroadcastStepMessage>> = {}) {
    const props: ComponentProps<typeof BroadcastStepMessage> = {
      state: state(),
      patch: vi.fn(),
      disabled: false,
      selectedTemplateId: null,
      onApplyTemplate: vi.fn(),
      ...over,
    };
    render(createElement(BroadcastStepMessage, props));
    return props;
  }

  it("patches category, title, subtitle and body as the admin types", () => {
    const { patch } = renderMessage();
    fireEvent.change(control(/^Category/), { target: { value: "reminder" } });
    fireEvent.change(control(/^Title/), { target: { value: "Jumu'ah" } });
    fireEvent.change(control(/^Subtitle/), { target: { value: "Friday" } });
    fireEvent.change(control(/^Body/), { target: { value: "Read Al-Kahf" } });
    expect(vi.mocked(patch).mock.calls).toEqual([
      [{ category: "reminder" }],
      [{ title: "Jumu'ah" }],
      [{ subtitle: "Friday" }],
      [{ body: "Read Al-Kahf" }],
    ]);
  });

  it("cuts pasted text at the field's limit and shows the character count", () => {
    const { patch } = renderMessage({ state: state({ title: "Eid" }) });
    fireEvent.change(control(/^Title/), {
      target: { value: "x".repeat(ADMIN_BROADCAST_TITLE_MAX + 20) },
    });
    expect(patch).toHaveBeenCalledWith({ title: "x".repeat(ADMIN_BROADCAST_TITLE_MAX) });
    expect(screen.getByText(`3/${ADMIN_BROADCAST_TITLE_MAX}`)).toBeTruthy();
  });

  it("previews the message being composed", () => {
    renderMessage({ state: state({ title: "Ramadan Mubarak", body: "Tap to see suhoor times" }) });
    expect(screen.getAllByText("Ramadan Mubarak").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Tap to see suhoor times").length).toBeGreaterThan(0);
  });

  it("applies a template directly on an empty message, but asks before replacing typed content", () => {
    const template = ADMIN_BROADCAST_TEMPLATES[0];
    if (!template) throw new Error("no templates");
    const empty = renderMessage();
    fireEvent.click(screen.getByRole("button", { name: /templates/i }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(template.name) }));
    expect(empty.onApplyTemplate).toHaveBeenCalledWith(template);
    cleanup();

    const typed = renderMessage({ state: state({ body: "draft" }) });
    fireEvent.click(screen.getByRole("button", { name: /templates/i }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(template.name) }));
    expect(typed.onApplyTemplate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Replace with template" }));
    expect(typed.onApplyTemplate).toHaveBeenCalledWith(template);
  });

  it("disables every input while a send is in progress", () => {
    renderMessage({ disabled: true });
    for (const label of [/^Category/, /^Title/, /^Subtitle/, /^Body/]) {
      expect(control<HTMLInputElement>(label).disabled).toBe(true);
    }
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /templates/i }).disabled).toBe(
      true,
    );
  });
});

/** The chip group whose `<p>` label is `label` (FilterOptionChips / SingleSelectChips). */
function chipGroup(label: string): HTMLElement {
  return screen.getByText(label, { selector: "p" }).parentElement as HTMLElement;
}

describe("BroadcastStepTarget", () => {
  const filterOptions = {
    platforms: [
      { value: "ios", label: "iOS", count: 1200 },
      { value: "android", label: "Android", count: 800 },
    ],
    locales: [{ value: "ur", label: "Urdu (ur)", count: 300 }],
    activityPresets: [
      { value: "7", label: "7 days" },
      { value: "30", label: "30 days" },
    ],
  };

  function renderTarget(over: Partial<ComponentProps<typeof BroadcastStepTarget>> = {}) {
    const props: ComponentProps<typeof BroadcastStepTarget> = {
      state: state(),
      patch: vi.fn(),
      patchFilters: vi.fn(),
      disabled: false,
      filterOptions,
      audienceCount: 2000,
      previewLoading: false,
      activeFilterCount: 0,
      audienceSummaryText: "All linked users",
      selectedFilterPresetId: null,
      onApplyFilterPreset: vi.fn(),
      onRefreshAudience: vi.fn(),
      ...over,
    };
    render(createElement(BroadcastStepTarget, props));
    return props;
  }

  it("shows the previewed reach (or that it is calculating / not previewed)", () => {
    renderTarget({ activeFilterCount: 2 });
    expect(screen.getByText(/2,000 users/)).toBeTruthy();
    expect(screen.getByText(/2 filters/)).toBeTruthy();
    cleanup();
    renderTarget({ previewLoading: true });
    expect(screen.getByText("Calculating…")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Refresh reach" }).disabled).toBe(
      true,
    );
    cleanup();
    renderTarget({ audienceCount: null });
    expect(screen.getByText("Reach not previewed")).toBeTruthy();
  });

  it("adds and clears platform / language filters", () => {
    const { patchFilters } = renderTarget();
    fireEvent.click(within(chipGroup("Platform")).getByRole("button", { name: /iOS/ }));
    expect(patchFilters).toHaveBeenLastCalledWith({ platforms: ["ios"] });
    fireEvent.click(within(chipGroup("Language")).getByRole("button", { name: /Urdu/ }));
    expect(patchFilters).toHaveBeenLastCalledWith({ locales: ["ur"] });
    cleanup();

    const selected = renderTarget({ state: state({ filters: { platforms: ["ios"] } }) });
    // Deselecting the last platform removes the filter instead of sending [].
    fireEvent.click(within(chipGroup("Platform")).getByRole("button", { name: /iOS/ }));
    expect(selected.patchFilters).toHaveBeenLastCalledWith({ platforms: undefined });
    cleanup();

    const locale = renderTarget({ state: state({ filters: { locales: ["ur"] } }) });
    fireEvent.click(within(chipGroup("Language")).getByRole("button", { name: /Urdu/ }));
    expect(locale.patchFilters).toHaveBeenLastCalledWith({ locales: undefined });
  });

  it("makes active-within and inactive-for mutually exclusive", () => {
    const { patchFilters } = renderTarget({ state: state({ filters: { inactiveForDays: 30 } }) });
    const activeGroup = chipGroup("Active within");
    fireEvent.click(within(activeGroup).getByRole("button", { name: "7 days" }));
    expect(patchFilters).toHaveBeenLastCalledWith({
      activeWithinDays: 7,
      inactiveForDays: undefined,
    });
    // "Any" clears active-within and keeps inactive-for.
    fireEvent.click(within(activeGroup).getByRole("button", { name: "Any" }));
    expect(patchFilters).toHaveBeenLastCalledWith({
      activeWithinDays: undefined,
      inactiveForDays: 30,
    });
    cleanup();

    const other = renderTarget({ state: state({ filters: { activeWithinDays: 7 } }) });
    const inactiveGroup = chipGroup("Inactive for");
    fireEvent.click(within(inactiveGroup).getByRole("button", { name: "30 days" }));
    expect(other.patchFilters).toHaveBeenLastCalledWith({
      inactiveForDays: 30,
      activeWithinDays: undefined,
    });
    // "Any" clears this filter and keeps the other one.
    fireEvent.click(within(inactiveGroup).getByRole("button", { name: "Any" }));
    expect(other.patchFilters).toHaveBeenLastCalledWith({
      inactiveForDays: undefined,
      activeWithinDays: 7,
    });
  });

  it("toggles delivery channels and refreshes reach on request", () => {
    const { patch, onRefreshAudience } = renderTarget();
    fireEvent.click(screen.getByRole("switch", { name: /Push/ }));
    expect(patch).toHaveBeenCalledWith({ sendPush: false });
    fireEvent.click(screen.getByRole("switch", { name: /In-app/ }));
    expect(patch).toHaveBeenCalledWith({ sendInApp: false });
    fireEvent.click(screen.getByRole("button", { name: "Refresh reach" }));
    expect(onRefreshAudience).toHaveBeenCalledTimes(1);
  });

  it("shows UTC date/time fields for fixed_utc and local ones (with the zone hint) for user_local", () => {
    renderTarget();
    expect(screen.queryByLabelText(/Date \(/)).toBeNull();
    cleanup();

    const fixed = renderTarget({ state: state({ scheduleMode: "fixed_utc" }) });
    fireEvent.change(control(/^Date \(UTC\)/), { target: { value: "2026-12-01" } });
    fireEvent.change(control(/^Time \(UTC\)/), { target: { value: "08:30" } });
    expect(fixed.patch).toHaveBeenCalledWith({ scheduleDate: "2026-12-01" });
    expect(fixed.patch).toHaveBeenCalledWith({ scheduleTime: "08:30" });
    expect(screen.queryByText(/their own time zone/)).toBeNull();
    cleanup();

    renderTarget({ state: state({ scheduleMode: "user_local" }) });
    expect(control(/^Date \(local\)/)).toBeTruthy();
    expect(control(/^Time \(local\)/)).toBeTruthy();
    expect(screen.getByText(/their own time zone/)).toBeTruthy();
  });

  it("switches schedule mode from the When select", () => {
    const { patch } = renderTarget();
    fireEvent.change(control(/^When/), { target: { value: "user_local" } });
    expect(patch).toHaveBeenCalledWith({ scheduleMode: "user_local" });
  });

  it("asks for a screen or an HTTPS URL depending on the tap destination", () => {
    const internal = renderTarget({ state: state({ linkType: "internal" }) });
    fireEvent.click(screen.getByRole("button", { name: /Tap action/ }));
    fireEvent.change(control(/^Destination/), { target: { value: "external" } });
    expect(internal.patch).toHaveBeenCalledWith({ linkType: "external" });
    const screenSelect = control<HTMLSelectElement>(/^Screen/);
    const screens = [...screenSelect.options].map((o) => o.value);
    expect(screens.length).toBeGreaterThan(0);
    fireEvent.change(screenSelect, { target: { value: screens.at(-1) } });
    expect(internal.patch).toHaveBeenCalledWith({ internalScreen: screens.at(-1) });
    expect(screen.queryByLabelText(/^URL/)).toBeNull();
    cleanup();

    const external = renderTarget({ state: state({ linkType: "external" }) });
    fireEvent.click(screen.getByRole("button", { name: /Tap action/ }));
    const url = control<HTMLInputElement>(/^URL/);
    expect(url.type).toBe("url");
    expect(url.required).toBe(true);
    fireEvent.change(url, { target: { value: "https://munibtracker.app/eid" } });
    expect(external.patch).toHaveBeenCalledWith({ externalUrl: "https://munibtracker.app/eid" });
    expect(screen.queryByLabelText(/^Screen/)).toBeNull();
  });

  it("disables filters and channels while a send is in progress", () => {
    renderTarget({ disabled: true });
    expect(
      within(chipGroup("Platform")).getByRole<HTMLButtonElement>("button", { name: /iOS/ })
        .disabled,
    ).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("switch", { name: /Push/ }).disabled).toBe(true);
    expect(control<HTMLSelectElement>(/^When/).disabled).toBe(true);
  });
});

describe("BroadcastStepReview", () => {
  function renderReview(over: Partial<ComponentProps<typeof BroadcastStepReview>> = {}) {
    const props: ComponentProps<typeof BroadcastStepReview> = {
      state: state({ title: "Eid Mubarak", body: "From the team" }),
      audienceCount: 1500,
      activeFilterCount: 0,
      confirmOpen: false,
      onOpenConfirm: vi.fn(),
      onCloseConfirm: vi.fn(),
      onConfirmSend: vi.fn(),
      canConfirm: true,
      busy: false,
      sent: false,
      onStartNew: vi.fn(),
      typedConfirmation: null,
      ...over,
    };
    render(createElement(BroadcastStepReview, props));
    return props;
  }

  it("opens the confirmation from the Send button showing the audience size", () => {
    const { onOpenConfirm } = renderReview();
    fireEvent.click(screen.getByRole("button", { name: "Send to 1,500 users" }));
    expect(onOpenConfirm).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no audience preview", { audienceCount: null }],
    ["an empty audience", { audienceCount: 0 }],
    ["a send that can't be confirmed", { canConfirm: false }],
  ])("disables Send for %s", (_label, over) => {
    renderReview(over);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Send to/ }).disabled).toBe(true);
  });

  it("asks 'start now' for immediate sends and 'schedule' otherwise", () => {
    renderReview({ confirmOpen: true });
    expect(screen.getByText(/Start sending now\?/)).toBeTruthy();
    cleanup();
    renderReview({ confirmOpen: true, state: state({ scheduleMode: "fixed_utc" }) });
    expect(screen.getByText(/Schedule this broadcast/)).toBeTruthy();
  });

  it("confirms or cancels from the open confirmation", () => {
    const { onConfirmSend, onCloseConfirm } = renderReview({ confirmOpen: true });
    fireEvent.click(screen.getByRole("button", { name: "Confirm send" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onConfirmSend).toHaveBeenCalledTimes(1);
    expect(onCloseConfirm).toHaveBeenCalledTimes(1);
  });

  it("locks Cancel and shows progress while sending", () => {
    renderReview({ confirmOpen: true, busy: true, canConfirm: false });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true);
    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "Sending…" });
    expect(confirm.disabled).toBe(true);
    expect(confirm.getAttribute("aria-busy")).toBe("true");
  });

  it("requires the typed audience size for a large broadcast and flags a mismatch", () => {
    const onChange = vi.fn();
    renderReview({
      confirmOpen: true,
      canConfirm: false,
      typedConfirmation: { value: "1,400", onChange, matches: false },
    });
    expect(screen.getByText(/This is a large broadcast/)).toBeTruthy();
    const input = screen.getByRole<HTMLInputElement>("textbox");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(input, { target: { value: "1,500" } });
    expect(onChange).toHaveBeenCalledWith("1,500");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Confirm send" }).disabled).toBe(
      true,
    );
  });

  it("asks for 0 rather than crashing when the audience preview is missing", () => {
    renderReview({
      audienceCount: null,
      confirmOpen: true,
      typedConfirmation: { value: "", onChange: vi.fn(), matches: false },
    });
    expect(screen.getByText(/This is a large broadcast/).textContent).toMatch(/size,\s*0,/);
  });

  it("does not flag an empty or matching typed confirmation", () => {
    renderReview({
      confirmOpen: true,
      typedConfirmation: { value: "", onChange: vi.fn(), matches: false },
    });
    expect(screen.getByRole("textbox").getAttribute("aria-invalid")).toBe("false");
    cleanup();
    renderReview({
      confirmOpen: true,
      typedConfirmation: { value: "1500", onChange: vi.fn(), matches: true },
    });
    expect(screen.getByRole("textbox").getAttribute("aria-invalid")).toBe("false");
  });

  it("offers to compose another broadcast once this one was sent", () => {
    const { onStartNew } = renderReview({ sent: true });
    expect(screen.queryByRole("button", { name: /^Send to/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Compose another broadcast" }));
    expect(onStartNew).toHaveBeenCalledTimes(1);
  });

  it("keeps the confirmation (not 'compose another') while the send is still busy", () => {
    renderReview({ sent: true, busy: true, confirmOpen: true });
    expect(screen.queryByRole("button", { name: "Compose another broadcast" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sending…" })).toBeTruthy();
  });
});
