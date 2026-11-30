import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@/test-support/intl";
import { ALL_DEVICES, DeviceLineup } from "./device-lineup";

/** Device names under each capture, in render order. */
function captions(container: HTMLElement): string[] {
  return [...container.querySelectorAll("figcaption")].map((c) => c.textContent ?? "");
}

describe("DeviceLineup", () => {
  it("puts big screens in their own row above the handhelds and watches", () => {
    const { container } = renderWithIntl(<DeviceLineup />);
    const rows = container.firstElementChild?.children ?? [];
    expect(rows).toHaveLength(2);
    expect(captions(rows[0] as HTMLElement)).toEqual(["TV", "Android tablet"]);
    expect(captions(rows[1] as HTMLElement)).toEqual([
      "iPad",
      "iPhone",
      "Android phone",
      "Apple Watch",
      "Wear OS watch",
    ]);
    expect(container.querySelectorAll("figure")).toHaveLength(ALL_DEVICES.length);
  });

  it("renders only the handheld row when no big screen is listed", () => {
    const { container } = renderWithIntl(
      <DeviceLineup items={[{ device: "iphone", scene: "tracker" }]} className="extra" />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass("extra");
    expect(root.children).toHaveLength(1);
    expect(captions(root)).toEqual(["iPhone"]);
    expect(screen.getByRole("img", { name: /iPhone: Salah tracker/ })).toBeInTheDocument();
  });

  it("renders only the big-screen row, with a footer under each device name", () => {
    const { container } = renderWithIntl(
      <DeviceLineup
        items={[{ device: "tv", scene: "home" }]}
        footer={(shot, name) => <a href={shot.src}>Download {name}</a>}
      />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.children).toHaveLength(1);
    expect(root.querySelector("figure")).toHaveClass("mx-auto");
    expect(screen.getByRole("link", { name: "Download TV" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/screenshots\/tv\/en\/dark\/home\.webp$/),
    );
  });
});
