// @vitest-environment jsdom
/**
 * Render tests for the ⌘K palette (`components/layout/command-palette.tsx`).
 * They live under lib/ because the admin Vitest config only collects `lib/**` tests.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type ComponentProps, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/layout/command-palette";
import { paletteCommandsFor, paletteSearchScopesFor } from "@/lib/command-palette";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

beforeEach(() => {
  // jsdom has no layout: the palette scrolls the highlighted option into view.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  push.mockReset();
});

type Props = ComponentProps<typeof CommandPalette>;

function props(over: Partial<Props> = {}): Props {
  return {
    commands: paletteCommandsFor("super_admin"),
    scopes: paletteSearchScopesFor("super_admin"),
    open: true,
    onOpenChange: vi.fn(),
    ...over,
  };
}

const input = () => screen.getByRole("combobox");
const activeOption = () => {
  const id = input().getAttribute("aria-activedescendant");
  return id ? document.getElementById(id) : null;
};

describe("CommandPalette", () => {
  it("renders nothing while closed", () => {
    render(createElement(CommandPalette, props({ open: false })));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("groups options under labelled ARIA groups inside the listbox", () => {
    render(createElement(CommandPalette, props()));
    const listbox = screen.getByRole("listbox");
    const goTo = within(listbox).getByRole("group", { name: "Go to" });
    expect(within(goTo).getByRole("option", { name: "Dashboard" })).toBeTruthy();
    const actions = within(listbox).getByRole("group", { name: "Quick actions" });
    expect(within(actions).getByRole("option", { name: "New broadcast" })).toBeTruthy();
    // Every listbox child is a group — headings never sit loose among options.
    expect([...listbox.children].every((child) => child.getAttribute("role") === "group")).toBe(
      true,
    );
  });

  it("moves the highlight with the arrow keys (wrapping) and opens it with Enter", () => {
    render(createElement(CommandPalette, props()));
    const options = screen.getAllByRole("option");
    expect(activeOption()).toBe(options[0]);

    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(activeOption()).toBe(options[1]);
    expect(options[1]?.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(input(), { key: "ArrowUp" });
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    expect(activeOption()).toBe(options.at(-1));

    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/dashboard");
  });

  it("filters as you type and hands a free-text query to the user search", () => {
    const onOpenChange = vi.fn();
    render(createElement(CommandPalette, props({ onOpenChange })));
    fireEvent.change(input(), { target: { value: "jane@example.com" } });
    const search = screen.getByRole("group", { name: "Search" });
    fireEvent.click(within(search).getByRole("option", { name: /Search users for/ }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(push).toHaveBeenCalledWith(`/users?q=${encodeURIComponent("jane@example.com")}`);
  });

  it("closes on Escape and toggles on ⌘K / Ctrl+K", () => {
    const onOpenChange = vi.fn();
    render(createElement(CommandPalette, props({ onOpenChange })));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    cleanup();
    render(createElement(CommandPalette, props({ open: false, onOpenChange })));
    fireEvent.keyDown(window, { key: "K", ctrlKey: true });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
  });

  it("starts every opening from an empty query and the first option", () => {
    const base = props();
    const { rerender } = render(createElement(CommandPalette, base));
    fireEvent.change(input(), { target: { value: "reports" } });
    fireEvent.keyDown(input(), { key: "ArrowDown" });

    act(() => rerender(createElement(CommandPalette, { ...base, open: false })));
    act(() => rerender(createElement(CommandPalette, { ...base, open: true })));

    expect((input() as HTMLInputElement).value).toBe("");
    expect(activeOption()).toBe(screen.getAllByRole("option")[0]);
    expect(document.activeElement).toBe(input());
  });
});
