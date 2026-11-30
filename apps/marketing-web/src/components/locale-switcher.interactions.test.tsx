import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { LOCALE_META } from "@/i18n/locales";
import { trackLanguageSwitch } from "@/lib/analytics";
import { renderWithIntl } from "@/test-support/intl";

vi.mock("@/lib/analytics");
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/features",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

afterEach(() => vi.clearAllMocks());

function openMenu() {
  const toggle = screen.getByRole("button", { name: "Language: English" });
  fireEvent.click(toggle);
  return { toggle, list: screen.getByRole("list", { name: "Language" }) };
}

/** jsdom can't navigate; stop the default so only the component's handler runs. */
function clickWithoutNavigating(link: HTMLElement) {
  link.addEventListener("click", (e) => e.preventDefault());
  fireEvent.click(link);
}

describe("LocaleSwitcher interactions", () => {
  it("ignores keys other than Escape", () => {
    renderWithIntl(<LocaleSwitcher />);
    const { toggle } = openMenu();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("closes on a pointer press outside, but not inside", () => {
    renderWithIntl(
      <div>
        <LocaleSwitcher />
        <p>Outside</p>
      </div>,
    );
    const { toggle, list } = openMenu();
    fireEvent.pointerDown(list);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.pointerDown(screen.getByText("Outside"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("reports a switch to another language and closes the menu", () => {
    const onNavigate = vi.fn();
    renderWithIntl(<LocaleSwitcher onNavigate={onNavigate} />);
    const { toggle, list } = openMenu();
    const arabic = within(list).getByRole("link", { name: new RegExp(LOCALE_META.ar.nativeName) });
    expect(arabic).not.toHaveAttribute("aria-current");
    expect(arabic).toHaveAttribute("dir", "rtl");
    clickWithoutNavigating(arabic);
    expect(trackLanguageSwitch).toHaveBeenCalledWith("en", "ar");
    expect(onNavigate).toHaveBeenCalled();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("does not report picking the current language", () => {
    renderWithIntl(<LocaleSwitcher />);
    const { list } = openMenu();
    clickWithoutNavigating(within(list).getByRole("link", { name: LOCALE_META.en.nativeName }));
    expect(trackLanguageSwitch).not.toHaveBeenCalled();
  });

  it("opens upward, aligned to the start edge", () => {
    renderWithIntl(<LocaleSwitcher direction="up" align="start" />);
    const { list } = openMenu();
    expect(list).toHaveClass("bottom-full", "start-0");
    expect(list).not.toHaveClass("top-full");
  });

  it("opens downward, aligned to the end edge, by default", () => {
    renderWithIntl(<LocaleSwitcher />);
    const { list } = openMenu();
    expect(list).toHaveClass("top-full", "end-0");
  });

  it("marks other languages unselected in the drawer list", () => {
    renderWithIntl(<LocaleSwitcher variant="list" />);
    const group = screen.getByRole("region", { name: "Language" });
    const urdu = within(group).getByRole("link", { name: LOCALE_META.ur.nativeName });
    expect(urdu).toHaveClass("border-white/15");
    expect(urdu).not.toHaveAttribute("aria-current");
  });
});
